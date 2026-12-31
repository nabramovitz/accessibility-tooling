import './hold-children.js';
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { views } from './views.js';
import { focusWatch, MAX_STOPS } from './focus.js';
import { lists } from './lists.js';
import { textLinks } from './text-links.js';
import { textHeadings } from './text-headings.js';
import { textLanguage } from './text-language.js';
import { textPurpose } from './text-purpose.js';
import { RUN_ONLY, axeToGaps, axeContrast, axeToChecks, addCheck } from './axe.js';
import { textColour } from './text-colour.js';
import { actions } from './act.js';

const AXE_PATH = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

const DROPPED = new Set(['generic', 'none', 'StaticText', 'InlineTextBox', 'LineBreak']);
const LANDMARKS = new Set(['banner', 'navigation', 'main', 'complementary', 'contentinfo', 'region', 'search', 'form']);

const CUSTOM = /^[a-z][a-z0-9._]*-[a-z0-9._-]*$/;

export function walk(node, fn, parent = null) {
  fn(node, parent);
  for (const child of node.c || []) walk(child, fn, node);
}

const prop = (ax, name) => (ax.properties || []).find((p) => p.name === name)?.value?.value;

function stateOf(ax) {
  const s = [];
  const expanded = prop(ax, 'expanded');
  if (expanded === true) s.push('expanded');
  if (expanded === false) s.push('collapsed');
  const checked = prop(ax, 'checked');
  if (checked === 'true' || checked === 'mixed') s.push('checked');
  const pressed = prop(ax, 'pressed');
  if (pressed === 'true' || pressed === 'mixed') s.push('pressed');
  if (prop(ax, 'disabled') === true) s.push('disabled');
  if (prop(ax, 'required') === true) s.push('required');
  // Chromium gives busy as 1, not true.
  if (prop(ax, 'busy')) s.push('busy');
  const invalid = prop(ax, 'invalid');
  if (invalid && invalid !== 'false') s.push('invalid');
  return s.join(', ');
}

function boxOf(ax, role) {
  const live = prop(ax, 'live');
  if (live === 'polite' || live === 'assertive') return { live };
  if (live) return undefined;
  if (role === 'alert') return { live: 'assertive' };
  if (role === 'status' || role === 'log') return { live: 'polite' };
  return undefined;
}

// The document an iframe shows, from its flat [name, value, ...] attribute
// list: about:srcdoc for srcdoc (it wins over src), else src without its
// query and fragment.
function frameSrc(attributes = []) {
  const attr = (name) => {
    for (let i = 0; i < attributes.length; i += 2) if (attributes[i] === name) return attributes[i + 1];
    return undefined;
  };
  if (attr('srcdoc') !== undefined) return 'about:srcdoc';
  const src = attr('src');
  return src ? src.split(/[?#]/)[0] : 'about:blank';
}

function indexDom(domRoot) {
  const dom = new Map(); // backendNodeId -> { name, parent, sort? }
  const notes = [];
  const visit = (n, parent) => {
    const entry = { name: n.nodeName.toLowerCase(), parent };
    // Chromium's accessibility tree has no sort property: read aria-sort here.
    const attrs = n.attributes || [];
    const at = attrs.indexOf('aria-sort');
    if (at >= 0 && at % 2 === 0) entry.sort = attrs[at + 1];
    dom.set(n.backendNodeId, entry);
    if (n.nodeName === 'IFRAME') notes.push(`iframe not read: ${frameSrc(n.attributes)}`);
    for (const c of [...(n.shadowRoots || []), ...(n.children || [])]) visit(c, n.backendNodeId);
  };
  visit(domRoot, null);
  return { dom, notes };
}

// Returns { root, nearestKept }; nearestKept(backendId) is the kept model node
// for that DOM node or its nearest ancestor.
export function buildTree(nodes, dom) {
  const customOf = (id) => {
    for (let x = id; x != null; x = dom.get(x)?.parent) {
      const name = dom.get(x)?.name;
      if (name && CUSTOM.test(name)) return name;
    }
    return undefined;
  };
  const ax = new Map(nodes.map((n) => [n.nodeId, n]));

  // backendDOMNodeId -> nearest kept model node
  const kept = new Map();
  const nearestKept = (backendId) => {
    for (let x = backendId; x != null; x = dom.get(x)?.parent) {
      if (kept.has(x)) return kept.get(x);
    }
    return undefined;
  };

  const roleOf = (n) => n.role?.value;
  const isKept = (n, isRoot) => {
    if (isRoot) return true;
    if (n.ignored) return false;
    const role = roleOf(n);
    return !DROPPED.has(role) || LANDMARKS.has(role) || prop(n, 'focusable') === true
      || CUSTOM.test(dom.get(n.backendDOMNodeId)?.name || '');
  };

  const build = (n, keptParent, isRoot) => {
    const role = roleOf(n);
    let here = keptParent;
    if (isKept(n, isRoot)) {
      const name = n.name?.value || '';
      const id = n.backendDOMNodeId != null ? `n${n.backendDOMNodeId}` : `a${n.nodeId}`;
      const node = { id, role, name };
      node.t = name || role;
      node.comp = customOf(n.backendDOMNodeId) || role;
      if (n.description?.value) node.desc = n.description.value;
      const sort = /^(columnheader|rowheader)$/.test(role) ? dom.get(n.backendDOMNodeId)?.sort : undefined;
      const sorted = { ascending: 'sorted ascending', descending: 'sorted descending', other: 'sorted' }[sort];
      const state = [stateOf(n), sorted].filter(Boolean).join(', ');
      if (state) node.state = state;
      if (role === 'heading') node.h = prop(n, 'level');
      if (role === 'link' && prop(n, 'url')) node.href = bare(prop(n, 'url')); // no query: it can hold a token
      if (LANDMARKS.has(role)) node.lm = role;
      const box = boxOf(n, role);
      if (box) node.box = box;
      node.c = [];
      if (keptParent) keptParent.c.push(node);
      here = node;
    } else if (role === 'StaticText' && !n.ignored && keptParent && n.name?.value) {
      keptParent.text = keptParent.text ? `${keptParent.text} ${n.name.value}` : n.name.value;
    }
    if (n.backendDOMNodeId != null && here) kept.set(n.backendDOMNodeId, here);
    for (const id of n.childIds || []) {
      const child = ax.get(id);
      if (child) build(child, here, false);
    }
    return here;
  };
  const root = build(nodes[0], null, true);
  return { root, nearestKept };
}

// Adds axe-core to each frame. A frame that refuses it (for example one that
// is removed while the page loads) is a note; the run goes on.
export async function addAxe(frames, notes) {
  for (const frame of frames) {
    try {
      await frame.addScriptTag({ path: AXE_PATH });
    } catch {
      notes.push(`axe not added to frame: ${bare(frame.url())}`);
    }
  }
}

// The nearest kept node of an axe-core target (one selector, or a path
// through shadow roots), or undefined when it cannot be placed.
export async function placeTarget(cdp, nearestKept, target) {
  if (target.length !== 1) return undefined;
  try {
    const path = [].concat(target[0]);
    const { result } = await cdp.send('Runtime.evaluate', {
      expression: `(() => { const p = ${JSON.stringify(path)};
        let e = document.querySelector(p[0]);
        for (const s of p.slice(1)) e = e && e.shadowRoot && e.shadowRoot.querySelector(s);
        return e; })()`,
      objectGroup: 'axe',
    });
    if (!result.objectId) return undefined;
    const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId });
    return nearestKept(node.backendNodeId);
  } catch {
    return undefined;
  }
}

// Runs axe-core and puts gaps (node.gaps) and contrast (node.contrast) on the
// nearest kept node. A target that cannot be placed is a gap on the root.
// When axe-core does not run, a note says why and the model has no gaps.
async function axePass(page, cdp, nearestKept, root, model, notes) {
  await addAxe(page.frames(), notes);
  let results;
  try {
    results = await page.evaluate((runOnly) => axe.run(document, { runOnly }), RUN_ONLY);
  } catch (e) {
    // Playwright starts the message with the call's name: "page.evaluate"
    // under Node.js, "evaluate" under Bun. The note is the same for both.
    const why = String(e.message).split(/\r?\n/)[0].replace(/^(?:page\.)?evaluate: (?:\w*Error: )?/, '');
    notes.push(`axe-core did not run: ${why}`);
    return;
  }

  // The version that ran, for the report.
  if (results.testEngine?.version) model.axeVersion = results.testEngine.version;
  for (const [sc, lists] of Object.entries(axeToChecks(results))) {
    for (const [list, ids] of Object.entries(lists)) ids.forEach((id) => addCheck(model.checks, sc, list, id));
  }

  const place = (target) => placeTarget(cdp, nearestKept, target);

  for (const g of axeToGaps(results)) {
    let node = await place(g.target);
    let why = g.why;
    if (!node) {
      node = root;
      why = `not placed: ${g.target.map((t) => [].concat(t).join(' ')).join(' > ')} - ${g.why}`;
    }
    (node.gaps ||= []).push(g.row ? [why, g.sc, g.goal, g.row] : [why, g.sc, g.goal]);
    (model.levels ||= {})[g.sc] = g.level;
  }
  for (const c of axeContrast(results)) {
    const node = await place(c.target);
    if (!node) continue;
    const { target, ...value } = c;
    const old = node.contrast;
    if (!old || (old.ratio === null && value.ratio !== null) || (value.ratio !== null && value.ratio < old.ratio)) {
      node.contrast = value;
    }
  }
}

const MAX_TABS = 500;
const ACTIVE = `(() => { let e = document.activeElement;
  while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement;
  return e; })()`;

// Moves the start of sequential focus to the top of the document, so the
// walk does not start where the page put focus (autofocus, a script). The
// start is a temporary element with tabindex 1 at the top of the body: from
// there, Tab goes to the first stop of the page order, positive tabindex
// first. A tabindex -1 start would skip the positive tabindex stops. The
// element is removed after the first Tab press.
const START = 'data-reader-path-start';
const TOP = `(() => { const e = document.createElement('span'); e.tabIndex = 1;
  e.setAttribute('${START}', ''); document.body.prepend(e); e.focus(); })()`;
const UNTOP = `(() => { const e = document.querySelector('[${START}]');
  const still = !!e && document.activeElement === e; if (e) e.remove(); return still; })()`;

// Presses Tab and gives `tab` (1-based) to the nearest kept node of each stop.
// Returns the result for 2.1.2: fail for a stop gap; review when the walk
// did not read every stop (an iframe, or MAX_TABS reached); else pass.
export async function tabWalk(page, cdp, nearestKept, root, notes, model, focus) {
  await cdp.send('Runtime.evaluate', { expression: TOP });
  const stop = (why, note) => {
    (root.gaps ||= []).push([why, '2.1.2', 'Tab moves focus to the next control']);
    (model.levels ||= {})['2.1.2'] = 'A';
    notes.push(note);
    return 'fail';
  };
  let unread = false;
  const end = () => (unread ? 'review' : 'pass');
  const seen = new Set();
  let first = null;
  let prev = null;
  let n = 0;
  for (let i = 0; i < MAX_TABS; i++) {
    await page.keyboard.press('Tab');
    if (i === 0) {
      const { result: still } = await cdp.send('Runtime.evaluate', { expression: UNTOP, returnByValue: true });
      if (still.value) return stop('Tab does not move focus out of this control.', 'Tab walk stopped: focus did not move');
    }
    await focus?.after();
    const { result } = await cdp.send('Runtime.evaluate', { expression: ACTIVE, objectGroup: 'tab' });
    if (!result.objectId) return end();
    const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId });
    if (node.nodeName === 'BODY') return end();
    const id = node.backendNodeId;
    if (node.nodeName === 'IFRAME') {
      if (id === prev) continue; // focus is moving inside the frame, which is not read
      notes.push(`Tab stops inside iframe not read: ${frameSrc(node.attributes)}`);
      unread = true;
    }
    if (id === prev) {
      // The stuck control, and its description: it may tell the way out.
      const at = nearestKept(id);
      if (at) notes.push(`Focus stuck on ${at.role} "${at.name}"${at.desc ? `; its description: "${at.desc}"` : ''}`);
      return stop('Tab does not move focus out of this control.', 'Tab walk stopped: focus did not move');
    }
    if (id === first) return end();
    if (seen.has(id)) {
      return stop('Tab moves focus round a loop and never back to the start.',
        'Tab walk stopped: focus loops without returning to the start');
    }
    seen.add(id);
    first ??= id;
    prev = id;
    const kept = nearestKept(id);
    if (kept && !kept.tab) kept.tab = ++n;
    if (node.nodeName !== 'IFRAME') await focus?.at(kept ?? root);
  }
  // No repeat in MAX_TABS presses: a long page, not a trap, but the rest
  // of the page is not checked.
  notes.push(`Tab walk stopped at ${MAX_TABS} Tab stops; the rest not recorded`);
  return 'review';
}

// From where the Tab walk ended, presses Shift+Tab back to the start: what
// covers each stop then. As many stops as the focus measures take.
async function backWalk(page, cdp, nearestKept, root, notes, focus) {
  const seen = new Set();
  let prev = null;
  for (let i = 0; i <= MAX_STOPS; i++) {
    await page.keyboard.press('Shift+Tab');
    const { result } = await cdp.send('Runtime.evaluate', { expression: ACTIVE, objectGroup: 'tab' });
    if (!result.objectId) return;
    const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId });
    const id = node.backendNodeId;
    if (node.nodeName === 'IFRAME' && id === prev) continue; // inside the frame
    prev = id;
    // The body: the end of the page before the first stop, or its start.
    if (node.nodeName === 'BODY') { if (seen.size) return; continue; }
    if (seen.has(id)) return;
    seen.add(id);
    await focus.back(nearestKept(id) ?? root);
  }
  notes.push(`Shift+Tab walk stopped after ${MAX_STOPS} Tab stops; what covers the rest not measured`);
}

// A url without its query, fragment, user name and password: these can
// hold sign-in tokens.
export function bare(u) {
  try {
    const x = new URL(u);
    x.search = '';
    x.hash = '';
    x.username = '';
    x.password = '';
    return x.href;
  } catch {
    return String(u).split(/[?#]/)[0];
  }
}

// The address of a page that was asked for by name: with its query, which
// can choose what the page shows, and without its fragment, user name and
// password.
export function address(u) {
  try { return bare(u) + new URL(u).search; } catch { return bare(u); }
}

// Where a page asked for as `url` landed. Of the query, only the parts
// that were asked for are kept: a redirect can add a token. A page that
// takes its whole query out of the address is still the page asked for.
export function landing(finalUrl, url) {
  const asked = new URL(url);
  if (!asked.search) return bare(finalUrl);
  const at = new URL(finalUrl);
  const kept = [...at.searchParams].filter(([name]) => asked.searchParams.has(name));
  if (!kept.length) return at.pathname === asked.pathname ? address(url) : bare(finalUrl);
  return `${bare(finalUrl)}?${new URLSearchParams(kept)}`;
}

const SIGN_IN = /\/(login|logout)\b/;
const NOT_FOUND = /^(error\s*)?(404|(404[\s:.-]+)?(page )?not found)[.!]?$/i;

// Why the page that loaded is not the page asked for, or null: the answer
// of the server, a sign-in page, a heading that says "not found", or a
// text the caller named (`texts`), such as the message of a lost connection.
async function wrongPage(page, response, url, texts = []) {
  if (response && response.status() >= 400) return `the server answered ${response.status()}`;
  if (SIGN_IN.test(new URL(page.url()).pathname) && !SIGN_IN.test(new URL(url).pathname)) return 'a sign-in page came in its place';
  const { heads, text } = await page.evaluate(() => ({
    heads: [...document.querySelectorAll('h1,h2,[role=heading]')].filter((h) => h.getClientRects().length).map((h) => h.innerText.replace(/\s+/g, ' ').trim()),
    text: (document.body?.innerText ?? '').replace(/\s+/g, ' '),
  })).catch(() => ({ heads: [], text: '' }));
  const head = heads.find((h) => h && NOT_FOUND.test(h));
  if (head) return `it says "${head}"`;
  const shown = texts.find((t) => text.includes(t));
  return shown ? `it shows "${shown}"` : null;
}

// The url for a command line argument: a url as it is, else a file path
// as a file: url. A scheme has two characters or more, so a Windows path
// such as C:\page.html is a path.
export function pageUrl(arg) {
  return /^[a-z][a-z0-9+.-]+:/i.test(arg) ? arg : pathToFileURL(arg).href;
}

// How long a page has had no request in flight. Call before goto(); the
// function it returns gives the idle time in ms (0 while a request is open).
// A stream (EventSource, WebSocket) stays open for good and is not counted.
export function watchRequests(page) {
  const open = new Set();
  let last = Date.now();
  page.on('request', (r) => {
    if (['eventsource', 'websocket'].includes(r.resourceType())) return;
    // A new document in the main frame: a request that this cut off ends
    // with no event, so forget the requests of the page that is gone. A
    // change of the address inside one document (a single-page app's
    // route) makes no such request and keeps its requests.
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) open.clear();
    open.add(r);
    last = Date.now();
  });
  const done = (r) => { if (open.delete(r)) last = Date.now(); };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  return () => (open.size ? 0 : Date.now() - last);
}

const IDLE = 500;
const IDLE_MAX = 30000;

// After the load event: the selector (waitFor), then no request in flight
// for `idle` ms (0 turns this off; it gives up after idleMax with a note),
// then the fixed wait (settle).
export async function ready(page, idleTime, opts = {}, notes = []) {
  if (opts.waitFor) await page.waitForSelector(opts.waitFor);
  const idle = opts.idle ?? IDLE;
  const max = opts.idleMax ?? IDLE_MAX;
  const from = Date.now();
  while (idle && idleTime() < idle) {
    if (Date.now() - from >= max) {
      notes.push(`Page still loading after ${Math.round(max / 1000)} s: a request is still in flight`);
      break;
    }
    await page.waitForTimeout(50);
  }
  if (opts.settle) await page.waitForTimeout(opts.settle);
}

// With the write guard on, a request with any method but GET, HEAD or
// OPTIONS is aborted before it leaves the browser, and `onBlock` gets
// "METHOD path" (no query or fragment: they can hold tokens). The guard
// is on the context, so a window opened by the page is guarded too.
// WebSocket opens are not routed and still go. `allowPost`: paths a POST
// may go to, for a site that takes its queries as POST; * is one part of
// a path. Only the person who runs the tool can say that they only read.
const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);
export async function guardWrites(context, onBlock, allowPost = []) {
  const reads = allowPost.map((p) => new RegExp(`^${p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`));
  await context.route('**/*', (route) => {
    const req = route.request();
    if (READ_ONLY.has(req.method())) return route.fallback();
    if (req.method() === 'POST' && reads.some((r) => r.test(new URL(req.url()).pathname))) return route.fallback();
    onBlock(`${req.method()} ${new URL(bare(req.url())).pathname}`);
    return route.abort();
  });
}

// opts: act (the write guard is on), allowPost (see guardWrites), notPage (texts that show a
// page is not the one asked for), leaveWrong (such a page is not read), storageState, ignoreHTTPSErrors, waitFor (a selector), idle (ms
// with no request in flight; default 500), settle (ms to wait after that).
// views (false: the default view only; no narrow, zoom, spacing or dark view,
// and no focus measure in the Tab walk; no lists for a person). skip(finalUrl, url):
// true ends the read after the load, with a model marked skipped.
// trace(line): called as each part of the read ends (--trace).
export async function generate(url, opts = {}) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      bypassCSP: true,
      ...(opts.ignoreHTTPSErrors ? { ignoreHTTPSErrors: true } : {}),
      ...(opts.storageState ? { storageState: opts.storageState } : {}),
    });
    const notes = [];
    // hook.current: where the action phase listens for the blocked writes of one action.
    const hook = { current: null };
    if (opts.act) await guardWrites(context, (w) => { notes.push(`write blocked: ${w}`); hook.current?.(w); }, opts.allowPost);
    const page = await context.newPage();
    const idleTime = watchRequests(page);
    const response = await page.goto(url, { waitUntil: 'load' });
    await ready(page, idleTime, opts, notes);
    const finalUrl = landing(page.url(), url);
    if (finalUrl !== address(url)) notes.push(`Page moved to ${finalUrl}`);
    opts.trace?.(`loaded ${finalUrl}`);
    const checksAt = Date.now();
    const wrong = await wrongPage(page, response, url, opts.notPage);
    if (wrong) {
      notes.push(`Not the page asked for: ${wrong}`);
      if (opts.leaveWrong) return { url, finalUrl, skipped: true, wrong, notes };
    }
    // opts.skip (from crawl): the page landed on one the run reads already.
    if (opts.skip?.(finalUrl, address(url))) return { url, finalUrl, skipped: true, notes };
    const cdp = await context.newCDPSession(page);

    const { root: domRoot } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const { dom, notes: domNotes } = indexDom(domRoot);
    notes.push(...domNotes);
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const { root, nearestKept } = buildTree(nodes, dom);
    walk(root, (n) => {
      if (n.lm === 'main' && !(n.c || []).length && !n.text) notes.push('Page content empty: main has no content after settle');
    });
    // The first sign that the page is still loading: a note only.
    const sign = [];
    walk(root, (n) => {
      const said = `${n.name} ${n.text || ''}`;
      if (n.role === 'progressbar' || (/^(status|alert)$/.test(n.role) && /\bloading\b/i.test(said)) || /\bbusy\b/.test(n.state || '')) sign.push(n);
    });
    if (sign.length) notes.push(`Page shows a loading sign: ${(sign[0].name || sign[0].text || sign[0].role).slice(0, 60)}`);
    const model = { checks: {} };
    await axePass(page, cdp, nearestKept, root, model, notes);
    const focus = opts.views !== false ? focusWatch(page, cdp, model, root, notes) : undefined;
    const walked = await tabWalk(page, cdp, nearestKept, root, notes, model, focus);
    addCheck(model.checks, '2.1.2', walked, 'tab-walk');
    // Not after a trap: Shift+Tab may not get out of it either.
    await focus?.finish(walked, walked === 'fail' ? null : () => backWalk(page, cdp, nearestKept, root, notes, focus));
    if (opts.views !== false) await lists(cdp, root, model, notes);
    if (opts.views !== false) await views(page, cdp, idleTime, opts, nearestKept, root, model, notes, focus.blank());
    textLinks(model, root);
    await textHeadings(page, cdp, nearestKept, root, model, notes);
    await textColour(page, cdp, nearestKept, root, model, notes);
    await textLanguage(page, root, model, notes);
    await textPurpose(page, cdp, nearestKept, root, model, notes);

    const title = await page.title();
    opts.trace?.(`checks done ${((Date.now() - checksAt) / 1000).toFixed(1)} s`);
    // Last: the actions change the page, so everything above is the page as loaded.
    if (opts.act) await actions(page, context, idleTime, opts, root, model, notes, hook);
    const version = browser.version();
    return {
      ...model,
      url,
      finalUrl,
      ...(response ? { status: response.status() } : {}),
      title,
      generated: new Date().toISOString(),
      browser: `chromium ${version}`,
      notes,
      root,
    };
  } finally {
    await browser.close();
  }
}

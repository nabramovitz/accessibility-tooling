// A run over a site: find the pages by their links, one page per route
// shape, then read each with generate(). The crawl follows links only; it
// never presses a button or sends a form.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, request } from 'playwright';
import { generate, bare, address, watchRequests, ready, guardWrites } from './generate.js';
import { render } from './render.js';

const ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)$/i;
const SIGN_IN = /\/(login|logout)\b/;

// One folder name per route shape: ids collapse, so one page stands for
// every page of that shape. `base` is the start page's directory, so a
// file: run gets short names. `search`: the query of an address asked for
// by name, as name=value parts with the same ids collapsed.
const MAX_VALUE = 40;
// After this many wrong pages one after the other the run stops: a lost
// connection makes every page wrong, and each costs its load.
const WRONG_STOP = 3;
export function shape(pathname, base = '/', search = '') {
  const rel = pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  const parts = rel.split('/').filter(Boolean).map((p) => (ID.test(p) ? 'id' : p));
  const safe = (s) => s.replace(/[^\w.-]/g, '-').slice(0, MAX_VALUE);
  const query = [...new URLSearchParams(search)].map(([k, v]) => `${safe(k)}=${ID.test(v) ? 'id' : safe(v)}`);
  return [parts.length ? parts.join('_') : 'root', ...query].join('_');
}

const dirOf = (u) => new URL(u).pathname.replace(/[^/]*$/, '');

const pageOptions = (opts) => ({
  ...(opts.ignoreHTTPSErrors ? { ignoreHTTPSErrors: true } : {}),
  ...(opts.storageState ? { storageState: opts.storageState } : {}),
});

// Breadth first over same-site links from `start`; one URL per shape.
// Up to two instances of a shape are opened and the links of both are
// followed; the run keeps the one with more same-site links (a tie keeps
// the first), so a first instance that is a dead end does not hide the
// pages below its shape.
export async function discover(start, opts = {}) {
  const max = opts.max ?? 100;
  const startUrl = new URL(start);
  const base = dirOf(start);
  const sameSite = (u) => u.protocol === startUrl.protocol && u.host === startUrl.host;
  const seen = new Map([[shape(startUrl.pathname, base), [bare(start)]]]);
  const linkCount = new Map();
  const queue = [bare(start)];
  const skipped = [];
  const stillLoading = [];
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(pageOptions(opts));
    if (opts.act) await guardWrites(context, () => {}, opts.allowPost);
    const page = await context.newPage();
    const idleTime = watchRequests(page);
    while (queue.length && seen.size < max) {
      const url = queue.shift();
      try {
        await page.goto(url, { waitUntil: 'load' });
        const notes = [];
        await ready(page, idleTime, opts, notes);
        if (notes.length) stillLoading.push(url);
      } catch (e) {
        skipped.push({ url, why: String(e.message).split('\n')[0] });
        continue;
      }
      if (SIGN_IN.test(new URL(page.url()).pathname)) {
        skipped.push({ url, why: 'a sign-in page came in its place; the crawl stopped' });
        break;
      }
      // A page that moves on by itself (meta refresh) destroys the first read.
      const links = () => page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
      const hrefs = await links().catch(async () => { await page.waitForLoadState('load').catch(() => {}); return links().catch(() => []); });
      const found = new Set();
      for (const h of hrefs) {
        if (!h || h.startsWith('#')) continue;
        let u;
        try { u = new URL(h, url); } catch { continue; }
        if (!sameSite(u) || SIGN_IN.test(u.pathname)) continue;
        const href = bare(u.href);
        found.add(href);
        const key = shape(u.pathname, base);
        const instances = seen.get(key);
        if (!instances) {
          if (seen.size >= max) continue;
          seen.set(key, [href]);
        } else if (instances.length < 2 && instances[0] !== href) {
          instances.push(href);
        } else continue;
        queue.push(href);
      }
      linkCount.set(url, found.size);
    }
  } finally {
    await browser.close();
  }
  const links = (u) => linkCount.get(u) ?? 0;
  const urls = [...seen.values()].map(([first, second]) => (second && links(second) > links(first) ? second : first));
  return { urls, skipped, stillLoading };
}

// Runs fn on each item, `jobs` at a time; the results keep the order of
// the items. After a failure no new item starts; the running ones end,
// then the first error is thrown.
export async function inPool(items, jobs, fn) {
  const out = new Array(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  const ends = await Promise.allSettled(Array.from({ length: Math.min(jobs, items.length) }, worker));
  const bad = ends.find((r) => r.status === 'rejected');
  if (bad) throw bad.reason;
  return out;
}

// The site's build, from a URL that names it (Stratos: /pp/v1/version):
// a shared site can be redeployed while a run reads it. JSON if it parses.
async function readBuild(url, opts) {
  const ctx = await request.newContext(opts.ignoreHTTPSErrors ? { ignoreHTTPSErrors: true } : {});
  try {
    const text = await (await ctx.get(url)).text();
    try { return JSON.parse(text); } catch { return text; }
  } catch (e) {
    return { error: String(e.message).split('\n')[0] };
  } finally {
    await ctx.dispose();
  }
}

// The session proposals (2.2.1, 2.2.3, 2.2.5, 2.2.6) are about the site, not
// a page: they stay on the first page that has them; each other page keeps
// its review rows and gets a note that names that page.
const SESSION = /^walk-session-/;
function sessionOnce(models) {
  const first = models.find((m) => (m.proposals || []).some((p) => SESSION.test(p.rule)));
  if (!first) return;
  for (const m of models) {
    if (m === first || !(m.proposals || []).some((p) => SESSION.test(p.rule))) continue;
    m.proposals = m.proposals.filter((p) => !SESSION.test(p.rule));
    m.notes.push(`The session proposals (2.2.1, 2.2.3, 2.2.5, 2.2.6) are on ${bare(first.finalUrl || first.url)}`);
  }
}

// The run: discover (or take `opts.urls`), read every page, write the run
// folder. A page that lands on another page of the run (one in the list,
// or one an earlier page landed on) is dropped, and not read past its load.
// `opts.add`: pages read as well, for those no link reaches (a page opened
// by a button, a tab shown on one app only); each stands for its shape in
// place of a found page. `opts.jobs`: the pages read at the same time
// (default 1). `opts.versionUrl`: the build is read before and after.
// `opts.trace(line)`: a line as each part ends (--trace); with a version
// URL the build is read again at each page start, and a change is a line.
export async function crawl(start, opts = {}) {
  const out = opts.out ?? 'reader-path-run';
  const trace = opts.trace;
  const before = opts.versionUrl ? await readBuild(opts.versionUrl, opts) : undefined;
  let seenBuild = JSON.stringify(before);
  const buildNow = (b) => {
    const now = JSON.stringify(b);
    if (now !== seenBuild) trace?.(`BUILD CHANGED ${now}`);
    seenBuild = now;
  };
  if (opts.versionUrl) trace?.(`build ${seenBuild}`);
  const found = opts.urls ? { urls: opts.urls.map(address), skipped: [], stillLoading: [] } : await discover(start, opts);
  const base = dirOf(start ?? found.urls[0]);
  if (opts.add) {
    const shapeOf = (u) => shape(new URL(u).pathname, base, new URL(u).search);
    const added = opts.add.map(address);
    const taken = new Set(added.map(shapeOf));
    found.urls = [...found.urls.filter((u) => !taken.has(shapeOf(u))), ...added];
  }
  const landed = new Set(found.urls);
  const skip = (finalUrl, url) => {
    if (finalUrl !== url && landed.has(finalUrl)) return true;
    landed.add(finalUrl);
    return false;
  };
  trace?.(`found ${found.urls.length} page(s)`);
  let wrongs = 0; // wrong pages since the last right one
  const read = async ([url, i]) => {
    if (wrongs >= WRONG_STOP) return { url, skipped: true, notRead: true };
    const tag = `page ${i + 1}/${found.urls.length}`;
    if (trace && opts.versionUrl) buildNow(await readBuild(opts.versionUrl, opts));
    trace?.(`${tag} start ${url}`);
    const at = Date.now();
    const m = await generate(url, { ...opts, leaveWrong: true, skip, trace: trace && ((l) => trace(`${tag} ${l}`)) })
      // One page that does not load, or fails half way, does not end the run.
      .catch((e) => ({ url, finalUrl: url, skipped: true, wrong: `it could not be read: ${String(e.message).split(/\r?\n/)[0].replace(/ at \S+$/, '')}` }));
    wrongs = m.wrong ? wrongs + 1 : 0;
    trace?.(`${tag} ${m.wrong ? `WRONG PAGE: ${m.wrong}` : m.skipped ? `dropped: lands on ${m.finalUrl}` : 'done'} ${((Date.now() - at) / 1000).toFixed(1)} s`);
    return m;
  };
  const models = await inPool(found.urls.map((u, i) => [u, i]), opts.jobs ?? 1, read);
  const dropped = models.filter((m) => m.skipped && !m.wrong && !m.notRead);
  const wrong = models.filter((m) => m.wrong).map((m) => ({ url: m.url, why: m.wrong }));
  const notRead = models.filter((m) => m.notRead).map((m) => m.url);
  const kept = models.filter((m) => !m.skipped);
  sessionOnce(kept);
  const names = new Map();
  const pages = kept.map((m) => {
    // The shape is in the model too: a person's decisions name it.
    // Two listed pages of one shape: the second is <shape>_2.
    const { pathname, search } = new URL(m.url);
    m.shape = shape(pathname, base, search);
    const n = (names.get(m.shape) ?? 0) + 1;
    names.set(m.shape, n);
    if (n > 1) m.shape += `_${n}`;
    const dir = join('pages', m.shape);
    mkdirSync(join(out, dir), { recursive: true });
    writeFileSync(join(out, dir, 'model.json'), JSON.stringify(m, null, 2) + '\n');
    writeFileSync(join(out, dir, 'index.html'), render(m));
    return { url: m.url, finalUrl: m.finalUrl, shape: m.shape, dir };
  });
  const after = opts.versionUrl ? await readBuild(opts.versionUrl, opts) : undefined;
  if (opts.versionUrl) buildNow(after);
  const build = opts.versionUrl ? { build: { before, after } } : {};
  const run = {
    start: start ?? null,
    act: !!opts.act,
    ...(opts.allowPost?.length ? { allowPost: opts.allowPost } : {}),
    ...build,
    generated: new Date().toISOString(),
    browser: kept[0]?.browser ?? null,
    pages,
    dropped: dropped.map((m) => ({ url: m.url, finalUrl: m.finalUrl })),
    wrong,
    notRead,
    skipped: found.skipped,
    loading: kept.filter((m) => m.notes.some((x) => x.startsWith('Page shows a loading sign'))).map((m) => m.url),
    discoverStillLoading: found.stillLoading,
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'run.json'), JSON.stringify(run, null, 2) + '\n');
  return { out, run };
}

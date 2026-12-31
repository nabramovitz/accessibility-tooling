import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generate } from '../src/generate.js';
import { render } from '../src/render.js';

// Short waits for the tests; the defaults are 2 s after idle and 10 s.
// No single keys and no idle watch unless a test asks (they cost seconds a page).
const FAST = { act: true, views: false, idle: 100, actAfter: 150, actIdle: 800, actHover: 150, actKeys: '', actWatch: 0, actSignIn: 500 };

// A site: `pages` maps a path to html (or a function of the request that
// ends the response itself). Every request is logged.
async function site(pages) {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const p = pages[req.url.split('?')[0]];
    if (typeof p === 'function') return p(req, res);
    if (p === undefined) { res.statusCode = req.method === 'GET' ? 404 : 204; return void res.end(); }
    res.setHeader('content-type', 'text/html');
    res.end(p);
  });
  await new Promise((r) => srv.listen(0, r));
  return {
    url: `http://localhost:${srv.address().port}/`,
    seen,
    writes: () => seen.filter((s) => /^(POST|PUT|PATCH|DELETE) /.test(s)),
    close: () => { srv.closeAllConnections?.(); srv.close(); },
  };
}

const page = (body) => `<!doctype html><html lang="en"><title>T</title><main><h1>T</h1>${body}</main>`;
const run = async (pages, opts = {}) => {
  const s = await site({ '/': page(pages.body ?? ''), ...(pages.routes || {}) });
  try { return { m: await generate(s.url, { ...FAST, ...opts }), s: { seen: [...s.seen], writes: s.writes() } }; } finally { s.close(); }
};
const action = (m, name) => m.actions.find((a) => a.name === name);
const rules = (m) => (m.proposals || []).map((p) => `${p.sc} ${p.rule}`);
const text = (a) => a.events.map((e) => `${e.type}: ${e.text}`).join(' | ');

const NATIVE_DIALOG = `<button id=o>Open</button><dialog id=d><p>Hi</p><button id=c>Close</button></dialog>
  <script>o.onclick = () => d.showModal(); c.onclick = () => d.close();</script>`;
const LOSING_DIALOG = `<button id=o>Open</button><div id=d role=dialog aria-label=Hi hidden><p>Hi</p><button id=c tabindex=0>Close</button></div>
  <script>const close = () => { d.hidden = true; document.activeElement.blur(); };
  o.onclick = () => { d.hidden = false; c.focus(); };
  d.onkeydown = (e) => { if (e.key === 'Escape') close(); }; c.onclick = close;</script>`;

test('a dialog that opens and returns focus: no finding, a pass', async () => {
  const { m } = await run({ body: NATIVE_DIALOG });
  const a = action(m, 'Open');
  assert.equal(a.kind, 'press');
  assert.ok(a.events.some((e) => e.type === 'context' && /dialog opened/.test(e.text)), text(a));
  assert.ok(a.events.some((e) => e.type === 'focus' && /returned/.test(e.text)), text(a));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.4.3')), []);
  assert.ok(m.checks['2.4.3'].pass.includes('walk-focus-return'));
  assert.ok(m.root.id && a.node, 'the action points at a node');
});

test('a dialog that does not return focus: a 2.4.3 proposal', async () => {
  const { m } = await run({ body: LOSING_DIALOG });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.4.3')), ['2.4.3 walk-focus-return']);
  assert.ok(m.checks['2.4.3'].review.includes('walk-focus-return'));
  assert.equal(m.checks['2.4.3'].fail?.includes('walk-focus-return') ?? false, false);
  assert.ok(m.proposals[0].say.includes('Open'));
});

// Names as a reader hears them: an icon word in an aria-hidden child is
// not part of the name ("Edit", not "editEdit").
const ICONS = `<button id=o><i aria-hidden="true">edit</i>Edit</button><button id=t><i aria-hidden="true">cancel</i>Cancel</button>
  <script>o.onclick = () => t.focus();</script>`;

test('a control\'s name leaves out an icon word hidden from readers', async () => {
  const { m } = await run({ body: ICONS });
  assert.ok(action(m, 'Edit'), m.actions.map((a) => a.name).join(', '));
  assert.ok(action(m, 'Cancel'), m.actions.map((a) => a.name).join(', '));
});

test('a control named by aria-labelledby or a label leaves out the hidden icon word', async () => {
  const { m } = await run({ body: `<span id=l><i aria-hidden="true">delete</i>Delete</span><button id=o aria-labelledby=l>x</button>
    <label for=c><i aria-hidden="true">check</i>Agree</label><input type=checkbox id=c>` });
  assert.ok(action(m, 'Delete') && action(m, 'Agree'), JSON.stringify(m.actions.map((x) => x.name)));
});

test('the control that gets focus is named without its hidden icon word', async () => {
  const { m } = await run({ body: ICONS });
  const a = m.actions.find((x) => /Edit$/.test(x.name));
  assert.ok(a.events.some((e) => e.type === 'focus' && e.to === 'button "Cancel"'), text(a));
});

const DELETE_CONFIRM = `<button id=o>Delete</button><dialog id=d><p>Sure?</p><button id=y>Confirm</button></dialog>
  <script>o.onclick = () => d.showModal(); y.onclick = () => fetch('/api/x', { method: 'DELETE' });</script>`;
const DELETE_NONE = `<button id=o>Delete</button><script>o.onclick = () => fetch('/api/x', { method: 'DELETE' });</script>`;

test('a delete with a confirm step: no write, no 3.3.4 proposal', async () => {
  const { m, s } = await run({ body: DELETE_CONFIRM });
  assert.deepEqual(s.writes, []);
  assert.deepEqual(rules(m).filter((r) => r.startsWith('3.3')), []);
});

test('a delete with no confirm step: blocked, recorded, proposed for 3.3.4 and 3.3.6', async () => {
  const { m, s } = await run({ body: DELETE_NONE });
  assert.deepEqual(s.writes, []);
  assert.ok(action(m, 'Delete').events.some((e) => e.type === 'write' && e.text === 'write blocked: DELETE /api/x'), text(action(m, 'Delete')));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('3.3')).sort(), ['3.3.4 walk-write-no-confirm', '3.3.6 walk-write-no-confirm-reversal']);
  assert.ok(m.checks['3.3.4'].review.includes('walk-write-no-confirm'));
});

test('3.3.4: the proposal names the three cases it covers, for a person to rule', async () => {
  const { m } = await run({ body: DELETE_NONE });
  const p = m.proposals.find((x) => x.rule === 'walk-write-no-confirm');
  assert.match(p.say, /legal commitment.*financial transaction.*stored data/, p.say);
});

test('3.3.4, 3.3.6: the proposals say the write was blocked, so an undo shown after it was not seen', async () => {
  const { m } = await run({ body: DELETE_NONE });
  for (const r of ['walk-write-no-confirm', 'walk-write-no-confirm-reversal']) assert.match(m.proposals.find((x) => x.rule === r).say, /blocked.*undo shown after/, r);
});

test('3.3.6: a favorite toggle that the same control undoes is reversible: no 3.3.4 or 3.3.6 proposal, a note', async () => {
  const { m } = await run({ body: `<div role=button tabindex=0 id=f aria-label="Add to favorites">*</div>
    <button id=p aria-pressed=false>Pin</button>
    <script>f.onclick = () => fetch('/pp/v1/favorites', { method: 'POST' }); p.onclick = () => fetch('/api/pin', { method: 'POST' });</script>` });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('3.3')), [], JSON.stringify(m.actions.map((x) => `${x.name}: ${text(x)}`)));
  for (const n of ['Add to favorites', 'Pin']) assert.ok(action(m, n).events.some((e) => e.type === 'note' && /toggle/.test(e.text)), text(action(m, n)));
});

const SNACK = (attrs) => `<button id=o>Save</button><div id=s ${attrs}></div><script>o.onclick = () => { s.textContent = 'Saved the thing'; };</script>`;

test('a snackbar with no live region: a 4.1.3 proposal', async () => {
  const { m } = await run({ body: SNACK('') });
  assert.ok(action(m, 'Save').events.some((e) => e.type === 'text' && /Saved the thing/.test(e.text)));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.3')), ['4.1.3 walk-live-missing']);
});

test('a snackbar in a live region: live text, a pass', async () => {
  const { m } = await run({ body: SNACK('role=status') });
  assert.ok(action(m, 'Save').events.some((e) => e.type === 'live' && /Saved the thing/.test(e.text)));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.3')), []);
  assert.ok(m.checks['4.1.3'].pass.includes('walk-live-missing'));
});

// A view switch: the cards are taken out and a table put in their place.
const VIEWS = `<button id=o>Switch to table view</button><div id=v><ul><li>nodejs-sample, running, 1 of 1 instances, 28 MB of 1 GB</li></ul></div>
  <script>o.onclick = () => { v.innerHTML = '<table><tr><th>Name</th><th>State</th></tr><tr><td>nodejs-sample</td><td>Running now</td></tr></table>'; };</script>`;

test('4.1.3: content asked for that replaces the view: no proposal, a note on the action', async () => {
  const { m } = await run({ body: VIEWS });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.3')), [], text(action(m, 'Switch to table view')));
  assert.ok(action(m, 'Switch to table view').events.some((e) => e.type === 'note' && /view replaced/.test(e.text)), text(action(m, 'Switch to table view')));
});

test('4.1.3: a short message that replaces another is still a status message', async () => {
  const { m } = await run({ body: `<button id=o>Save</button><p id=s>Not saved yet</p><script>o.onclick = () => { s.innerHTML = '<span>Saved the thing</span>'; };</script>` });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.3')), ['4.1.3 walk-live-missing']);
});

// A menu button whose item opens a dialog: the menu closes, and when the
// dialog closes focus goes back to the menu button (the item is gone).
const MENU_DIALOG = `<div><button id=mb aria-haspopup=menu aria-expanded=false>Row actions</button><div id=mu hidden><button id=del>Delete</button></div></div>
  <dialog id=d><p>Delete it?</p><button id=c>Cancel</button></dialog>
  <script>mb.onclick = () => { mu.hidden = !mu.hidden; mb.setAttribute('aria-expanded', String(!mu.hidden)); };
  del.onclick = () => { mu.hidden = true; mb.setAttribute('aria-expanded', 'false'); d.showModal(); };
  d.onclose = () => mb.focus(); c.onclick = () => d.close();</script>`;

test('2.4.3: focus back on the menu button after a dialog opened from its menu: a pass', async () => {
  const { m } = await run({ body: MENU_DIALOG });
  const a = action(m, 'Delete');
  assert.ok(a && a.events.some((e) => e.type === 'focus' && /returned/.test(e.text)), JSON.stringify(m.actions.map((x) => `${x.name}: ${text(x)}`)));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.4.3')), []);
});

// A button that says it opens a menu; `role`: the popup's role, '' for none.
const POPUP = (role) => `<div><button id=mb aria-haspopup=menu aria-expanded=false>Row actions</button>
  <div id=mu ${role ? `role=${role}` : ''} hidden><button ${role ? 'role=menuitem' : ''}>Edit</button></div></div>
  <script>mb.onclick = () => { mu.hidden = !mu.hidden; mb.setAttribute('aria-expanded', String(!mu.hidden)); };</script>`;

test('4.1.2: a button with aria-haspopup=menu whose popup has no menu role: a proposal', async () => {
  const { m } = await run({ body: POPUP('') });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.2')), ['4.1.2 walk-popup-role'], JSON.stringify(m.actions.map((x) => `${x.name}: ${text(x)}`)));
  assert.match(m.proposals.find((x) => x.rule === 'walk-popup-role').say, /"Row actions".*menu/);
});

test('4.1.2: the popup has the role the button names: no proposal, a pass', async () => {
  const { m } = await run({ body: POPUP('menu') });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.2')), []);
  assert.ok(m.checks['4.1.2'].pass.includes('walk-popup-role'));
});

// A drawer that a button opens (aria-expanded, aria-controls), fixed on
// the left, over the button after it. `esc`: Escape closes it, focus
// stays. `width`: the drawer's width (300 covers all of "Favorites").
const DRAWER = ({ esc = true, width = 300 } = {}) => `<button id=t aria-expanded=false aria-controls=nav style="position:absolute;right:20px;top:20px">Toggle menu</button>
  <nav id=nav hidden style="position:fixed;left:0;top:0;width:${width}px;height:100vh;z-index:1;background:#eee"><a href="#apps">Apps</a></nav>
  <button style="position:absolute;left:20px;top:200px;width:120px;height:40px">Favorites</button>
  <script>t.onclick = () => { nav.hidden = !nav.hidden; t.setAttribute('aria-expanded', String(!nav.hidden)); if (!nav.hidden) nav.querySelector('a').focus(); };
  ${esc ? `document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !nav.hidden) { nav.hidden = true; t.setAttribute('aria-expanded', 'false'); } });` : ''}</script>`;
// A control that goes away as the press starts, so the press fails.
test('2.4.3: a press that failed is no lost focus', async () => {
  const { m } = await run({ body: `<button id=g>Gone</button><script>g.onmouseover = () => { if (document.activeElement === g) g.remove(); };</script>` });
  assert.ok(m.actions.some((a) => a.name === 'Gone' && /could not press/.test(text(a))), JSON.stringify(m.actions));
  assert.ok(!rules(m).includes('2.4.3 walk-focus-lost'), rules(m).join());
});

const cover = (m) => (m.proposals || []).filter((p) => p.rule.startsWith('walk-opened-cover'));

test('2.4.11: a control under a drawer the person opened, Escape closes it: a warning (proposal), not a gap', async () => {
  const { m } = await run({ body: DRAWER() });
  assert.deepEqual(rules(m).filter((r) => /^2\.4\.1[12]/.test(r)).sort(), ['2.4.11 walk-opened-cover', '2.4.12 walk-opened-cover-enhanced']);
  const say = cover(m).find((p) => p.sc === '2.4.11').say;
  assert.match(say, /"Toggle menu"/);
  assert.match(say, /Favorites/);
  assert.match(say, /0 % of it shows/);
  assert.match(say, /Escape closes it and focus stays/);
  assert.ok(m.checks['2.4.11'].review.includes('walk-opened-cover'));
  assert.equal(m.checks['2.4.11'].fail?.length ?? 0, 0);
});

test('2.4.11: the same drawer with no Escape: the warning says so', async () => {
  const { m } = await run({ body: DRAWER({ esc: false }) });
  assert.match(cover(m).find((p) => p.sc === '2.4.11').say, /Escape does not close it/);
});

test('2.4.11: a drawer that goes away a moment after Escape: one Escape closes it', async () => {
  const late = DRAWER().replace("nav.hidden = true; t.setAttribute('aria-expanded', 'false');", "setTimeout(() => { nav.hidden = true; t.setAttribute('aria-expanded', 'false'); }, 60);");
  const { m } = await run({ body: late });
  assert.match(cover(m).find((p) => p.sc === '2.4.11').say, /\. Escape closes it and focus stays/);
});

test('2.4.11: a drawer that moves focus at Escape and goes away a moment after: focus moves', async () => {
  const late = DRAWER().replace("nav.hidden = true; t.setAttribute('aria-expanded', 'false');", "t.focus(); setTimeout(() => { nav.hidden = true; t.setAttribute('aria-expanded', 'false'); }, 60);");
  const { m } = await run({ body: late });
  assert.match(cover(m).find((p) => p.sc === '2.4.11').say, /\. Escape closes it and focus moves to button "Toggle menu"/);
});

test('2.4.11: Escape closes the tooltip of the control first: a second Escape closes the drawer', async () => {
  const tip = `<script>let tip = true; window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tip) { tip = false; e.stopPropagation(); } }, true);</script>`;
  const { m } = await run({ body: DRAWER() + tip });
  const say = cover(m).find((p) => p.sc === '2.4.11').say;
  assert.match(say, /A second Escape closes it and focus stays/);
  assert.doesNotMatch(say, /does not close it/);
});

test('2.4.12: a narrow drawer over a part of the control: a 2.4.12 warning only', async () => {
  const { m } = await run({ body: DRAWER({ width: 80 }) });
  assert.deepEqual(cover(m).map((p) => `${p.sc} ${p.rule}`), ['2.4.12 walk-opened-cover-enhanced']);
  assert.match(cover(m)[0].say, /50 % of it shows/);
});

test('2.4.11: opened content over no control: no warning, a pass', async () => {
  const { m } = await run({ body: DRAWER().replace('left:0;top:0;width:300px;height:100vh', 'left:0;top:300px;width:300px;height:40px') });
  assert.deepEqual(cover(m), []);
  assert.ok(m.checks['2.4.11'].pass.includes('walk-opened-cover'));
});

// Text that is not a status message: no 4.1.3 proposal (seen on the lab).
const noLive = async (body) => {
  const { m } = await run({ body });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.3')), [], JSON.stringify(m.actions.map((a) => text(a))));
};

test('4.1.3: the text of a dialog added inside an overlay is not a status message', () => noLive(
  `<button id=o>Open</button><div id=ov></div>
  <script>o.onclick = () => { ov.innerHTML = '<div class=pane><div role=dialog aria-label=Sure><p>Are you sure?</p><button>Cancel</button></div></div>'; };
  document.onkeydown = (e) => { if (e.key === 'Escape') ov.innerHTML = ''; };</script>`));

test('4.1.3: text after the address changed is a new page, not a status message', () => noLive(
  `<button id=o>Edit</button><div id=v></div>
  <script>o.onclick = () => { history.pushState({}, '', '/edit'); v.textContent = 'Edit the application name'; };</script>`));

test('4.1.3: text drawn again as it was, or a clock that ticks, is not new', () => noLive(
  `<button id=o>Sort</button><ul id=l><li>alpha</li><li>beta</li></ul><p id=c>Uptime 4h 25m 18s</p>
  <script>o.onclick = () => { l.innerHTML = '<li>beta</li><li>alpha</li>'; c.textContent = 'Uptime 4h 25m 19s'; };</script>`));

test('4.1.3: a clock that drops a zero part (52m, then 52m 1s) is not new', () => noLive(
  `<button id=o>Sort</button><p id=c>Uptime 40d 15h 52m</p>
  <script>o.onclick = () => { c.textContent = 'Uptime 40d 15h 52m 1s'; };</script>`));

test('4.1.3: the pressed button changing its own text is not a status message', () => noLive(
  `<button id=o><span>Show secrets</span></button>
  <script>o.onclick = () => { o.innerHTML = '<span>Hide secrets</span>'; };</script>`));

test('4.1.3: the pressed button drawn again with new text, focus on it, is not a status message', () => noLive(
  `<div id=w><button id=o>Show secrets</button></div>
  <script>w.onclick = () => { w.innerHTML = '<button id=n>Hide secrets</button>'; n.focus(); };</script>`));

test('4.1.3: text drawn again is compared as read: hidden parts and icon words left out on both sides', () => noLive(
  `<button id=o>Summary</button><ul id=l><li>alpha <i aria-hidden="true">sort</i><span hidden>(1 of 2)</span></li></ul>
  <script>o.onclick = () => { l.innerHTML = l.innerHTML; };</script>`));

test('4.1.3: an icon word hidden from readers is not read', () => noLive(
  `<button id=o>Copy</button><span id=i></span>
  <script>o.onclick = () => { i.innerHTML = '<span aria-hidden="true">check_circle</span>'; };</script>`));

test('4.1.3: new text beside a live message in the same action is not proposed', () => noLive(
  `<button id=o>Switch theme</button><span id=lab>Light</span><div role=status id=st></div>
  <script>o.onclick = () => { lab.textContent = 'Dark'; st.textContent = 'Dark mode activated'; };</script>`));

test('4.1.3: the new label of a button in a row is not a status message', () => noLive(
  `<button id=o>Sort</button><ul id=l><li>alpha <button>Next: beta</button></li><li>beta <button>Last</button></li></ul>
  <script>o.onclick = () => { l.querySelector('button').textContent = 'Next: gamma'; };</script>`));

test('4.1.3: a block of fields that a press shows is not a status message', () => noLive(
  `<button id=o>Show filters</button><div id=f></div>
  <script>o.onclick = () => { f.innerHTML = '<div><label for=a>Org</label><button id=a>All orgs</button><label>Size <select><option>Small</option></select></label></div>'; };</script>`));

test('4.1.3: more rows of a list are not a status message', () => noLive(
  `<button id=o>More</button><table><tbody id=t><tr><td>alpha</td><td>1</td></tr><tr><td>beta</td><td>2</td></tr></tbody></table>
  <script>o.onclick = () => { t.insertAdjacentHTML('beforeend', '<tr><td>gamma ray</td><td>3</td></tr>'); };</script>`));

// What stays a proposal: text that says how the press went.
const statusText = async (body) => {
  const { m } = await run({ body });
  return (m.proposals || []).filter((p) => p.rule === 'walk-live-missing').map((p) => p.say).join();
};

test('4.1.3: a message in the only row of an emptied table is a status message', async () => {
  assert.match(await statusText(`<button id=o>Filter</button><table><tbody id=t><tr><td>alpha</td><td>1</td></tr></tbody></table>
    <script>o.onclick = () => { t.innerHTML = '<tr><td colspan=2>Nothing matches the filter <button>Clear</button></td></tr>'; };</script>`), /Nothing matches the filter/);
});

test('4.1.3: a state that changes in a row of a list is a status message', async () => {
  assert.match(await statusText(`<button id=o>Stop</button><table><tbody id=t><tr><td>alpha</td><td>Running</td></tr><tr><td>beta</td><td>Running</td></tr></tbody></table>
    <script>o.onclick = () => { t.rows[0].cells[1].textContent = 'Stopping'; };</script>`), /Stopping/);
});

test('4.1.3: an error added to the label of a field is a status message', async () => {
  assert.match(await statusText(`<button id=o>Save</button><label id=l>Name <input></label>
    <script>o.onclick = () => { const s = document.createElement('span'); s.textContent = 'Enter a name'; l.append(s); };</script>`), /Enter a name/);
});

test('3.3.4: signing out is not a change to the person\'s data', async () => {
  const { m } = await run({ body: `<button id=o>Sign out</button><script>o.onclick = () => fetch('/logout', { method: 'POST' });</script>` });
  assert.ok(action(m, 'Sign out').events.some((e) => e.type === 'write'));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('3.3')), []);
});

test('a select that navigates on change: a 3.2.2 proposal', async () => {
  const { m } = await run({
    body: `<label>Go to <select id=s aria-label=Section onchange="location.href='/two'"><option>One</option><option value=/two>Two</option></select></label>`,
    routes: { '/two': page('<p>two</p>') },
  });
  const a = action(m, 'Section');
  assert.ok(a.events.some((e) => e.type === 'context' && /url/.test(e.text)), text(a));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('3.2')), ['3.2.2 walk-context-input']);
});

// 3.2.2: a filter that keeps its choice in the query of the address.
const FILTER = (then) => `<h1 id=h>Orgs</h1><label><input id=c type=checkbox> Running</label>
<script>c.onchange = () => { ${then} };</script>`;

test('3.2.2: a checkbox that changes only the query of the address: no proposal, a pass', async () => {
  const { m } = await run({ body: FILTER("history.replaceState(null, '', '?state=running')") });
  assert.ok(action(m, 'Running').events.some((e) => e.type === 'context' && /url/.test(e.text)), 'the address change is still recorded');
  assert.deepEqual(rules(m).filter((r) => r.startsWith('3.2')), []);
  assert.ok(m.checks['3.2.2']?.pass?.includes('walk-context-input'), JSON.stringify(m.checks['3.2.2']));
});

for (const [what, then] of [
  ['loads the page again', "location.search = '?state=running'"],
  ['shows a page with another heading', "history.pushState(null, '', '?view=apps'); h.textContent = 'Apps'"],
  ['shows a page with another title', "history.pushState(null, '', '?view=apps'); document.title = 'Apps'"],
  ['changes the path', "history.pushState(null, '', '/apps')"],
]) {
  test(`3.2.2: a checkbox that ${what}: a proposal`, async () => {
    const { m } = await run({ body: FILTER(then) });
    assert.deepEqual(rules(m).filter((r) => r.startsWith('3.2')), ['3.2.2 walk-context-input']);
  });
}

test('a control that opens a dialog on focus alone: a 3.2.1 proposal', async () => {
  const { m } = await run({
    body: `<button id=o onfocus="d.hidden = false">Jump</button><div id=d role=dialog aria-label=Hi hidden>Hi</div>`,
  });
  assert.equal(action(m, 'Jump').kind, 'focus', JSON.stringify(m.actions));
  assert.ok(rules(m).includes('3.2.1 walk-context-focus'));
});

test('a dialog with no Escape: "dialog did not close", the page is loaded again, the walk goes on', async () => {
  const { m } = await run({
    body: `<button id=o>Open</button><div id=d role=dialog aria-label=Trap hidden><p>Stuck</p></div>
      <script>o.onclick = () => { d.hidden = false; }; d.onkeydown = (e) => e.preventDefault();</script>
      <button id=n>Next</button>`,
  });
  assert.ok(action(m, 'Open').events.some((e) => /dialog did not close/.test(e.text)), text(action(m, 'Open')));
  assert.ok(action(m, 'Next'), 'the next control was pressed after the reload');
});

test('an action that signs out indirectly: "signed out by the action", the state is loaded again, the walk goes on', async () => {
  const login = (req, res) => { res.setHeader('content-type', 'text/html'); res.end(page('<h1>Sign in</h1>')); };
  const home = (req, res) => {
    if (!/sid=1/.test(req.headers.cookie || '')) { res.statusCode = 302; res.setHeader('location', '/login'); return void res.end(); }
    res.setHeader('content-type', 'text/html');
    res.end(page(`<button id=o>Refresh</button><button id=n>Other</button>
      <script>o.onclick = () => fetch('/api/data').then((r) => { if (r.status === 401) location.href = '/login'; });</script>`));
  };
  const s = await site({
    '/': home, '/login': login,
    '/api/data': (req, res) => { res.statusCode = 401; res.setHeader('set-cookie', 'sid=; Max-Age=0; Path=/'); res.end(); },
  });
  try {
    const state = { cookies: [{ name: 'sid', value: '1', domain: 'localhost', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] };
    const m = await generate(s.url, { ...FAST, storageState: state });
    assert.ok(action(m, 'Refresh').events.some((e) => e.text === 'signed out by the action'), text(action(m, 'Refresh')));
    assert.ok(action(m, 'Other'), 'pressed after the session was restored');
    assert.equal(m.title, 'T');
  } finally { s.close(); }
});

test('policy: one action for a control in each row; links away and the SSH page are left; sign out goes last', async () => {
  const rows = [1, 2, 3].map((i) => `<li>Row ${i} <button>Delete row ${i}</button> <button>Edit row ${i}</button></li>`).join('');
  const { m } = await run({
    body: `<ul>${rows}</ul><button>Sign out</button><button>Menu</button><a href="/elsewhere">Away</a><a href="#top">Top</a>`,
    routes: { '/elsewhere': page('x') },
  });
  const names = m.actions.map((a) => a.name);
  assert.equal(names.filter((n) => /^Delete/.test(n)).length, 1);
  assert.equal(names.filter((n) => /^Edit/.test(n)).length, 1);
  assert.ok(names.includes('Delete row 1'), 'pressed on the first row');
  assert.ok(!names.includes('Away'));
  assert.ok(names.includes('Top'));
  assert.equal(names.at(-1), 'Sign out');
});

test('the SSH page is not acted on', async () => {
  const s = await site({ '/': page('<button>Go</button>'), '/ssh': page('<div class=xterm></div><button>Go</button>') });
  try {
    const m = await generate(`${s.url}ssh`, { ...FAST });
    assert.deepEqual(m.actions ?? [], []);
    assert.ok(m.notes.some((n) => /SSH/.test(n)));
  } finally { s.close(); }
});

test('a nameless control is one action, even when a press adds another like it before it', async () => {
  // Each press adds a nameless button of the same shape before the first
  // (up to 20, so the test ends even when the key is not stable).
  const { m } = await run({ body: `<div><button class=add id=b></button></div>
    <script>let n = 0; b.onclick = () => { if (n++ < 20) { const x = document.createElement('button'); x.className = 'add'; b.before(x); } };</script>` });
  assert.equal(m.actions.filter((a) => a.name === '').length, 1);
});

test('a page that keeps adding new controls stops at the action limit, with a note', async () => {
  // Each press adds a button with a new name (letters, so not alike).
  const { m } = await run({ body: `<div id=box><button>Add a</button></div>
    <script>let n = 0; box.onclick = () => { if (n < 20) { const x = document.createElement('button'); x.textContent = 'Add ' + 'bcdefghijklmnopqrstuv'[n++]; box.append(x); } };</script>` }, { actMax: 5 });
  assert.equal(m.actions.length, 5);
  assert.ok(m.notes.includes('actions stopped at 5'), m.notes.join(' | '));
});

test('without --act nothing new runs', async () => {
  const s = await site({ '/': page(DELETE_NONE) });
  try {
    const m = await generate(s.url, { views: false, idle: 100 });
    assert.equal(m.actions, undefined);
    assert.deepEqual((m.proposals || []).filter((p) => /^walk-/.test(p.rule)), []);
    assert.deepEqual(s.seen.filter((x) => /^DELETE/.test(x)), []);
  } finally { s.close(); }
});

test('the review page: a Timeline section, hidden when the model has no actions', async () => {
  const { m } = await run({ body: SNACK('') });
  const dir = mkdtempSync(join(tmpdir(), 'reader-path-'));
  const browser = await chromium.launch();
  try {
    const shown = async (model) => {
      const f = join(dir, `${Math.random()}.html`);
      writeFileSync(f, render(model));
      const p = await browser.newPage();
      await p.goto(pathToFileURL(f).href);
      const r = await p.evaluate(() => ({ hidden: document.querySelector('#timeline').hidden, h: document.querySelector('#timeline h2')?.textContent, items: document.querySelectorAll('#timeline li').length, text: document.querySelector('#timeline').textContent }));
      await p.close();
      return r;
    };
    const withActions = await shown(m);
    assert.equal(withActions.hidden, false);
    assert.equal(withActions.h, 'Timeline');
    assert.ok(withActions.items >= 1 && /Save/.test(withActions.text) && /Saved the thing/.test(withActions.text), withActions.text);
    const { actions, ...old } = m;
    assert.equal((await shown(old)).hidden, true);
  } finally { await browser.close(); }
});

// ---- Hover and focus content (1.4.13) ----

// A tooltip on a button, shown on hover and on focus. esc: Escape hides it;
// stay: it stays when the pointer moves onto it; vanish: it hides by itself
// after 400 ms.
const TIP = ({ esc = true, stay = true, vanish = false } = {}) => `<style>.w{position:relative;display:inline-block}#t{position:absolute;top:100%;left:0;white-space:nowrap;background:#eee}</style>
  <span class=w><button id=b>Info</button><span id=t hidden>Shows the info</span></span>
  <script>const hide = () => { t.hidden = true; };
  const show = () => { t.hidden = false; ${vanish ? 'setTimeout(hide, 400);' : ''} };
  b.onmouseenter = b.onfocus = show; b.onblur = hide;
  ${stay ? 'b.parentNode.onmouseleave = hide;' : 'b.onmouseleave = hide;'}
  ${esc ? "document.onkeydown = (e) => { if (e.key === 'Escape') hide(); };" : ''}</script>`;
const OPTS = {};
const tipActs = (m) => m.actions.filter((a) => a.name === 'Info' && /^(hover|focus)$/.test(a.kind));
const sc1413 = (m) => (m.proposals || []).filter((p) => p.sc === '1.4.13').map((p) => p.rule).sort();

test('1.4.13: a tooltip that Escape closes, stays on, and stays 1 s: hover and focus actions, no finding, a pass', async () => {
  const { m } = await run({ body: TIP() }, OPTS);
  assert.deepEqual(tipActs(m).map((a) => a.kind), ['hover', 'focus'], JSON.stringify(m.actions));
  const h = tipActs(m)[0];
  assert.ok(h.events.some((e) => e.type === 'content' && /Shows the info/.test(e.text)), text(h));
  for (const type of ['persist', 'dismiss', 'hoverable']) assert.ok(h.events.some((e) => e.type === type && e.ok === true), `${type}: ${text(h)}`);
  assert.deepEqual(sc1413(m), []);
  assert.deepEqual(tipActs(m)[1].events.map((e) => e.type).filter((t) => t !== 'content').sort(), ['dismiss', 'persist']);
  for (const r of ['walk-hover-dismiss', 'walk-hover-hoverable', 'walk-hover-persist']) assert.ok(m.checks['1.4.13'].pass.includes(r), r);
});

test('1.4.13: a tooltip that Escape does not close: a dismiss proposal, on hover and on focus', async () => {
  const { m } = await run({ body: TIP({ esc: false }) }, OPTS);
  assert.deepEqual(sc1413(m), ['walk-hover-dismiss', 'walk-hover-dismiss']);
  assert.ok(m.checks['1.4.13'].review.includes('walk-hover-dismiss'));
  assert.equal(m.checks['1.4.13'].fail?.length ?? 0, 0);
  assert.ok(!m.checks['1.4.13'].pass?.includes('walk-hover-dismiss'));
  assert.ok(m.proposals.find((p) => p.rule === 'walk-hover-dismiss').say.includes('Info'));
});

test('1.4.13: a tooltip that goes when the pointer and focus leave: the page is not loaded again for it', async () => {
  const { m, s } = await run({ body: TIP() }, OPTS);
  assert.deepEqual(sc1413(m), []);
  // 6 loads before: the walk's own 3, and one each for the hoverable test and after the hover and the focus.
  assert.equal(s.seen.filter((x) => x === 'GET /').length, 3, JSON.stringify(s.seen));
});

test('1.4.13: the content shown on hover is read without its hidden icon word', async () => {
  const { m } = await run({ body: TIP().replace('>Shows the info<', '><i aria-hidden="true">info</i>Shows the info<') }, OPTS);
  const c = tipActs(m)[0].events.find((e) => e.type === 'content');
  assert.equal(c.text, 'appears on hover: "Shows the info"');
});

test('1.4.13: a tooltip that vanishes when the pointer moves onto it: a hoverable proposal, for hover only', async () => {
  const { m } = await run({ body: TIP({ stay: false }) }, OPTS);
  assert.deepEqual(sc1413(m), ['walk-hover-hoverable']);
  assert.ok(tipActs(m)[0].events.some((e) => e.type === 'hoverable' && e.ok === false), text(tipActs(m)[0]));
});

test('1.4.13: a tooltip that disappears by itself in under 1 s: a persist proposal', async () => {
  const { m } = await run({ body: TIP({ vanish: true }) }, OPTS);
  assert.deepEqual(sc1413(m), ['walk-hover-persist', 'walk-hover-persist']);
  assert.ok(tipActs(m)[0].events.some((e) => e.type === 'persist' && e.ok === false), text(tipActs(m)[0]));
});

test('1.4.13: a control with no hover or focus content: no action, no finding, no check', async () => {
  const { m } = await run({ body: '<button id=b>Plain</button>' }, OPTS);
  assert.deepEqual(m.actions.map((a) => `${a.kind} ${a.name}`), ['press Plain']);
  assert.deepEqual(sc1413(m), []);
  assert.equal(m.checks['1.4.13'], undefined);
});

test('4.1.3: a tooltip added on hover is not a status message when the control is pressed', async () => {
  const { m } = await run({ body: `<span style="position:relative"><button id=b>Info</button></span>
    <script>let t; b.onmouseenter = () => { t = document.createElement('span'); t.textContent = 'Shows the info'; b.after(t); };
    b.onmouseleave = () => t && t.remove(); b.onclick = () => {};</script>` }, OPTS);
  assert.ok(tipActs(m).length, JSON.stringify(m.actions));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('4.1.3')), [], JSON.stringify(m.actions.map(text)));
});

test('the review page: the Timeline shows a hover action and its events', async () => {
  const { m } = await run({ body: TIP({ esc: false }) }, OPTS);
  const dir = mkdtempSync(join(tmpdir(), 'reader-path-'));
  const f = join(dir, 'r.html');
  writeFileSync(f, render(m));
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage();
    await p.goto(pathToFileURL(f).href);
    const t = await p.evaluate(() => document.querySelector('#timeline').textContent);
    assert.ok(/Info/.test(t) && /hover/.test(t) && /Shows the info/.test(t) && /Escape/.test(t), t);
  } finally { await browser.close(); }
});

// ---- Single keys (2.1.4) and updates by themselves (2.2.2, 2.2.4). ----

const SEARCH_KEY = `<div id=panel hidden><label>Search the site <input id=q></label></div>
  <script>document.addEventListener('keydown', (e) => { if (e.key === 's' && e.target === document.body) { panel.hidden = false; q.focus(); } });</script>`;
const kinds = (m, kind) => m.actions.filter((a) => a.kind === kind);

test('2.1.4: "s" on the page body opens search: a key action and a proposal; other keys leave none', async () => {
  const { m } = await run({ body: SEARCH_KEY }, { actKeys: 'as' });
  assert.deepEqual(kinds(m, 'key').map((a) => a.name), ['Key "s"'], JSON.stringify(m.actions));
  assert.ok(kinds(m, 'key')[0].events.some((e) => e.type === 'focus'), text(kinds(m, 'key')[0]));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.1.4')), ['2.1.4 walk-single-key']);
  assert.ok(m.proposals.find((p) => p.rule === 'walk-single-key').say.includes('"s"'));
  assert.ok(m.checks['2.1.4'].review.includes('walk-single-key'));
});

test('2.1.4: a shortcut that works only in a field, every key tried: no finding, a pass', async () => {
  const { m } = await run({ body: `<label>Name <input id=f></label><p id=o></p>
    <script>f.addEventListener('keydown', (e) => { if (e.key === 's') o.textContent = 'Saved'; });</script>` }, { actKeys: undefined });
  assert.deepEqual(kinds(m, 'key'), []);
  assert.ok(m.checks['2.1.4'].pass.includes('walk-single-key'), JSON.stringify(m.checks['2.1.4']));
});

test('2.1.4: with a field focused at load, the keys go to the page body, not into the field', async () => {
  const { m, s } = await run({
    body: `<label>Find <input id=f autofocus></label><p id=o></p>
      <script>f.oninput = () => fetch('/typed');
      document.addEventListener('keydown', (e) => { if (e.key === 'k' && e.target === document.body) o.textContent = 'Shortcut used'; });</script>`,
  }, { actKeys: 'ak' });
  assert.ok(!s.seen.some((x) => x.includes('/typed')), s.seen.join(' '));
  assert.deepEqual(kinds(m, 'key').map((a) => a.name), ['Key "k"']);
});

const TICKER = (pause) => `<section aria-label="Events"><h2>Events</h2>${pause ? '<button id=p>Pause</button>' : ''}<ul><li id=e>Event one</li></ul></section>
  <script>const w = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  let n = 0, t = setInterval(() => { e.textContent = 'Event ' + w[++n % w.length]; }, 150);
  ${pause ? 'p.onclick = () => clearInterval(t);' : ''}</script>`;

test('2.2.2: a list that updates by itself with no pause control: an idle action and proposals for 2.2.2 and 2.2.4', async () => {
  const { m } = await run({ body: TICKER(false) }, { actWatch: 1200 });
  const idle = kinds(m, 'idle');
  assert.deepEqual(idle.map((a) => a.name), ['Events'], JSON.stringify(m.actions));
  assert.ok(idle[0].events.some((e) => e.type === 'update'), text(idle[0]));
  assert.deepEqual(rules(m).filter((r) => /^2\.2\./.test(r)).sort(), ['2.2.2 walk-update-no-pause', '2.2.4 walk-update-no-pause-interrupt']);
  assert.ok(m.checks['2.2.2'].review.includes('walk-update-no-pause'));
});

test('2.2.2: the same list with a Pause button beside it: no finding, a pass', async () => {
  const { m } = await run({ body: TICKER(true) }, { actWatch: 1200 });
  assert.equal(kinds(m, 'idle').length, 1, JSON.stringify(m.actions));
  assert.deepEqual(rules(m).filter((r) => /^2\.2\./.test(r)), []);
  assert.ok(m.checks['2.2.2'].pass.includes('walk-update-no-pause'));
  assert.ok(m.checks['2.2.4'].pass.includes('walk-update-no-pause-interrupt'));
});

test('2.2.2: a block named by its heading is named without the heading\'s hidden icon word', async () => {
  const { m } = await run({ body: TICKER(false).replace('<section aria-label="Events"><h2>Events</h2>', '<section><h2><i aria-hidden="true">event</i>Events</h2>') }, { actWatch: 1200 });
  assert.deepEqual(kinds(m, 'idle').map((a) => a.name), ['Events'], JSON.stringify(m.actions));
});

test('2.2.2: text that changes once after load is not an update: no idle action, no walk check', async () => {
  const { m } = await run({ body: `<section aria-label="News"><p id=x>Loading</p></section>
    <script>setTimeout(() => { x.textContent = 'All quiet'; }, 200);</script>` }, { actWatch: 1000 });
  assert.deepEqual(kinds(m, 'idle'), []);
  const c = m.checks['2.2.2'] ?? {};
  assert.deepEqual([...(c.pass ?? []), ...(c.review ?? [])].filter((r) => r.startsWith('walk-')), []);
});

test('2.1.4: on a page that updates by itself, new text after a key is not the key\'s doing', async () => {
  const { m } = await run({ body: TICKER(false) }, { actWatch: 1000, actKeys: 'ab' });
  assert.deepEqual(kinds(m, 'key'), [], JSON.stringify(kinds(m, 'key')));
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.1.4')), []);
});

// ---- Forms (3.3.1, 3.3.3) and steppers (3.3.7). ----

// A form with its own checks (novalidate). `style`: 'linked' (text, linked by
// aria-describedby, names the field), 'border' (a red border only), 'vague'
// (linked text with no hint of the fix), 'loose' (text not linked, not naming it).
const FORM = (style) => `<form id=f novalidate>
  <label for=n>Name</label><input id=n aria-describedby=ne><span id=ne></span>
  <label for=a>Age</label><input id=a type=number aria-describedby=ae><span id=ae></span>
  <button>Save</button></form><p id=loose></p>
  <script>const say = (field, box, msg) => {
    if (${JSON.stringify(style)} === 'border') { field.style.borderColor = 'rgb(255, 0, 0)'; return; }
    field.setAttribute('aria-invalid', 'true');
    if (${JSON.stringify(style)} === 'loose') loose.textContent += ' This is wrong.'; else box.textContent = msg;
  };
  f.onsubmit = (e) => { e.preventDefault(); ne.textContent = ae.textContent = ''; loose.textContent = '';
    for (const x of [n, a]) { x.removeAttribute('aria-invalid'); x.style.borderColor = ''; }
    if (!n.value) say(n, ne, 'Name is required: enter a name');
    if (a.validity.badInput) say(a, ae, ${JSON.stringify(style)} === 'vague' ? 'Age is wrong' : 'Age must be a number, such as 42');
    if (n.value && !a.validity.badInput) fetch('/save', { method: 'POST' }); };</script>`;
const submits = (m) => m.actions.filter((a) => a.kind === 'submit');
const sc = (m, re) => rules(m).filter((r) => re.test(r)).sort();

test('3.3.1: a form whose errors are text linked to the field and name it: one submit action, two submits, no finding, passes', async () => {
  const { m, s } = await run({ body: FORM('linked') });
  assert.equal(submits(m).length, 1, JSON.stringify(m.actions.map((a) => a.kind)));
  assert.equal(submits(m)[0].events.filter((e) => e.type === 'submit').length, 2, text(submits(m)[0]));
  assert.ok(submits(m).some((a) => a.events.some((e) => e.type === 'error' && /Name is required/.test(e.text))), submits(m).map(text).join(' || '));
  assert.ok(submits(m).some((a) => a.events.some((e) => e.type === 'error' && /such as 42/.test(e.text))), submits(m).map(text).join(' || '));
  assert.deepEqual(sc(m, /^3\.3\.[13] /), [], JSON.stringify(m.proposals) + submits(m).map(text).join(' || '));
  assert.ok(m.checks['3.3.1'].pass.includes('walk-error-no-text'));
  assert.ok(m.checks['3.3.3'].pass.includes('walk-error-no-suggestion'));
  assert.deepEqual(s.writes, [], 'no write left the browser');
});

test('a form is named by its submit button without the button\'s hidden icon word', async () => {
  const { m } = await run({ body: FORM('linked').replace('<button>Save</button>', '<button><i aria-hidden="true">save</i>Save</button>') });
  assert.deepEqual(submits(m).map((a) => a.name), ['Save']);
});

test('3.3.1: a field marked in error by a red border only: a no-text proposal', async () => {
  const { m } = await run({ body: FORM('border') });
  assert.ok(sc(m, /^3\.3\.1 /).includes('3.3.1 walk-error-no-text'), JSON.stringify(rules(m)));
  assert.ok(m.proposals.find((p) => p.rule === 'walk-error-no-text').say.includes('Name'));
  assert.ok(m.checks['3.3.1'].review.includes('walk-error-no-text'));
});

test('3.3.1: error text that is not linked to the field and does not name it: an unnamed proposal', async () => {
  const { m } = await run({ body: FORM('loose') });
  assert.ok(sc(m, /^3\.3\.1 /).includes('3.3.1 walk-error-unnamed'), JSON.stringify(rules(m)));
  assert.ok(!sc(m, /^3\.3\.1 /).includes('3.3.1 walk-error-no-text'));
});

test('3.3.3: an error after a wrong value with no hint of the fix: a suggestion proposal', async () => {
  const { m } = await run({ body: FORM('vague') });
  assert.deepEqual(sc(m, /^3\.3\.3 /), ['3.3.3 walk-error-no-suggestion']);
  assert.ok(m.proposals.find((p) => p.rule === 'walk-error-no-suggestion').say.includes('Age is wrong'));
});

test('3.3.1: the browser\'s own check (required, type=email): its message counts, no finding', async () => {
  const { m } = await run({ body: `<form><label for=e>Email</label><input id=e type=email required><button>Send</button></form>` });
  assert.ok(submits(m).some((a) => a.events.some((e) => e.type === 'error' && /browser/.test(e.text))), submits(m).map(text).join(' || '));
  assert.deepEqual(sc(m, /^3\.3\.[13] /), []);
  assert.ok(m.checks['3.3.1'].pass.includes('walk-error-no-text'));
});

// Two steps; the second asks for the organization again, empty or filled.
const STEPPER = (prefill) => `<div id=s1><label for=o1>Organization</label><input id=o1><button id=next>Next</button></div>
  <div id=s2 hidden><label for=o2>Organization</label><input id=o2><label for=sp>Space</label><input id=sp><button id=go>Create</button></div>
  <script>next.onclick = () => { s1.hidden = true; s2.hidden = false; ${prefill ? 'o2.value = o1.value;' : ''} };
  go.onclick = () => fetch('/create', { method: 'POST' });</script>`;

test('3.3.7: a stepper that asks for the organization again, empty: a steps action and a redundant-entry proposal', async () => {
  const { m, s } = await run({ body: STEPPER(false) });
  const st = m.actions.filter((a) => a.kind === 'steps');
  assert.equal(st.length, 1, JSON.stringify(m.actions.map((a) => `${a.kind} ${a.name}`)));
  assert.ok(st[0].events.some((e) => e.type === 'step' && /Organization/.test(e.text) && /Space/.test(e.text)), text(st[0]));
  assert.deepEqual(sc(m, /^3\.3\.7 /), ['3.3.7 walk-redundant-entry']);
  assert.ok(m.proposals.find((p) => p.rule === 'walk-redundant-entry').say.includes('Organization'));
  assert.deepEqual(s.writes, []);
});

test('3.3.7: the same stepper with the organization filled in again: no finding, a pass', async () => {
  const { m } = await run({ body: STEPPER(true) });
  assert.deepEqual(sc(m, /^3\.3\.7 /), []);
  assert.ok(m.checks['3.3.7'].pass.includes('walk-redundant-entry'));
});

test('3.3.7: a Next that does not go on ends the steps with a note', async () => {
  const { m } = await run({ body: `<label for=x>Name</label><input id=x><button>Next</button>` });
  const st = m.actions.filter((a) => a.kind === 'steps');
  assert.equal(st.length, 1);
  assert.ok(st[0].events.some((e) => e.type === 'note' && /did not go on/.test(e.text)), text(st[0]));
  assert.equal(m.checks['3.3.7'], undefined);
});

test('3.3.7: a list paginator\'s "Next page" is not a stepper: no steps action', async () => {
  const { m } = await run({ body: `<label for=q>Filter</label><input id=q><ul><li>One</li></ul><button aria-label="Next page">›</button>` });
  assert.deepEqual(m.actions.filter((a) => a.kind === 'steps'), [], JSON.stringify(m.actions.map((a) => `${a.kind} ${a.name}`)));
});

// ---- Reads with no action: pointers (2.5.x), order (1.3.2), words (1.3.3),
// location (2.4.8), the session (2.2.x), the sign-in page (3.3.8, 3.3.9). ----

const walkRules = (m, sc) => { const c = m.checks[sc] ?? {}; return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.filter((r) => r.startsWith('walk-'))]).filter(([, v]) => v.length)); };

test('2.5.2: a button that acts on mouse down: a down action and a proposal; one that acts on click, with a down listener, is not', async () => {
  const { m } = await run({ body: `<button id=d>Show</button><p id=o></p><button id=r>Ripple</button>
    <script>d.addEventListener('mousedown', () => { o.textContent = 'Shown on down'; });
    r.addEventListener('mousedown', () => r.appendChild(document.createElement('span')));
    r.addEventListener('click', () => { o.textContent = 'Shown on click'; });</script>` });
  const down = m.actions.filter((a) => a.kind === 'down');
  assert.deepEqual(down.map((a) => a.name), ['Show'], JSON.stringify(m.actions.map((a) => `${a.kind} ${a.name}`)));
  assert.deepEqual(sc(m, /^2\.5\.2 /), ['2.5.2 walk-down-event']);
  assert.ok(m.proposals.find((p) => p.rule === 'walk-down-event').say.includes('"Show"'));
});

test('2.5.2: only click handlers: no down action, a pass', async () => {
  const { m } = await run({ body: `<button id=r>Ripple</button><p id=o></p>
    <script>r.addEventListener('mousedown', () => r.appendChild(document.createElement('span')));
    r.addEventListener('click', () => { o.textContent = 'Shown on click'; });</script>` });
  assert.deepEqual(m.actions.filter((a) => a.kind === 'down'), []);
  assert.deepEqual(walkRules(m, '2.5.2'), { pass: ['walk-down-event'] });
});

const POINTERS = `<div id=sw aria-label="Photos" role=region>Swipe photos</div>
  <ul><li draggable=true>Drag me</li></ul>
  <style>body { touch-action: none }</style>
  <script>sw.addEventListener('touchmove', () => {}); window.addEventListener('deviceorientation', () => {});</script>`;

test('2.5.1, 2.5.4, 2.5.6, 2.5.7: a swipe, a drag, device motion and touch turned off: a proposal each', async () => {
  const { m } = await run({ body: POINTERS });
  assert.deepEqual(sc(m, /^2\.5\.[1467] /), ['2.5.1 walk-gesture', '2.5.4 walk-motion', '2.5.6 walk-input-limited', '2.5.7 walk-drag']);
  assert.ok(m.proposals.find((p) => p.rule === 'walk-gesture').say.includes('Photos'));
  assert.ok(m.proposals.find((p) => p.rule === 'walk-drag').say.includes('Drag me'));
});

test('2.5.1, 2.5.4, 2.5.6, 2.5.7: a plain page: no proposal, a pass each', async () => {
  const { m } = await run({ body: '<p>Plain</p><button>Save</button>' });
  assert.deepEqual(sc(m, /^2\.5\.[1467] /), []);
  for (const [n, r] of [['2.5.1', 'walk-gesture'], ['2.5.4', 'walk-motion'], ['2.5.6', 'walk-input-limited'], ['2.5.7', 'walk-drag']]) {
    assert.deepEqual(walkRules(m, n), { pass: [r] }, n);
  }
});

test('1.3.2: two paragraphs drawn in the reverse of their reading order: a proposal', async () => {
  const { m } = await run({ body: `<div style="display:flex;flex-direction:column-reverse"><p>First in the code</p><p>Second in the code</p></div>` });
  assert.deepEqual(sc(m, /^1\.3\.2 /), ['1.3.2 walk-order']);
  assert.ok(m.proposals.find((p) => p.rule === 'walk-order').say.includes('Second in the code'));
});

const HIDDEN = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border-width:0';
const LINE = (inner) => `<div style="position:relative;padding-left:200px"><button>Show options</button>${inner}</div>`;

test('1.3.2: a text only for screen readers has no place on the screen: no proposal, a pass', async () => {
  for (const inner of [`<span role=status style="${HIDDEN};left:0;top:5px">Sorted by name</span>`, `<div style="${HIDDEN};left:0;top:5px"><p>Sorted by name</p></div>`]) {
    const { m } = await run({ body: LINE(inner) });
    assert.deepEqual(sc(m, /^1\.3\.2 /), [], inner);
    assert.deepEqual(walkRules(m, '1.3.2'), { pass: ['walk-order'] }, inner);
  }
});

test('1.3.2: the same text drawn before the button: a proposal', async () => {
  const { m } = await run({ body: LINE('<span style="position:absolute;left:0;top:5px">Sorted by name</span>') });
  assert.deepEqual(sc(m, /^1\.3\.2 /), ['1.3.2 walk-order']);
});

test('1.3.2: two columns read one after the other: no proposal, a pass', async () => {
  const { m } = await run({ body: `<div style="display:grid;grid-template-columns:1fr 1fr"><div><p>Left one</p><p>Left two</p><p>Left three</p></div><div><p>Right one</p><p>Right two</p></div></div>` });
  assert.deepEqual(sc(m, /^1\.3\.2 /), []);
  assert.deepEqual(walkRules(m, '1.3.2'), { pass: ['walk-order'] });
});

test('1.3.3: an instruction by shape and place: a proposal; plain words: a pass', async () => {
  const a = (await run({ body: '<p>Press the round button on the right to go on.</p>' })).m;
  assert.deepEqual(sc(a, /^1\.3\.3 /), ['1.3.3 walk-sensory']);
  assert.ok(a.proposals.find((p) => p.rule === 'walk-sensory').say.includes('round button on the right'));
  const b = (await run({ body: '<p>Press Save to go on. All rights reserved.</p>' })).m;
  assert.deepEqual(sc(b, /^1\.3\.3 /), []);
  assert.deepEqual(walkRules(b, '1.3.3'), { pass: ['walk-sensory'] });
});

test('2.4.8: the page records whether it says where the person is (a breadcrumb or a current item)', async () => {
  const a = (await run({ body: '<nav aria-label="Breadcrumb"><a href="/">Home</a> / <span>Apps</span></nav>' })).m;
  assert.equal(a.location, 'breadcrumb');
  const b = (await run({ body: '<nav aria-label="Main"><a href="/" aria-current="page">Home</a></nav>' })).m;
  assert.equal(b.location, 'current');
  const c = (await run({ body: '<p>Nothing</p>' })).m;
  assert.equal(c.location, null);
});

const SESSION = (mins) => ({ cookies: [{ name: 'sess', value: 'v', domain: 'localhost', path: '/', expires: mins < 0 ? -1 : Math.round(Date.now() / 1000) + mins * 60, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] });

test('2.2.1: a session cookie that ends in 30 min: a note and proposals for 2.2.1, 2.2.3, 2.2.5, 2.2.6', async () => {
  const { m } = await run({ body: '<p>App</p>' }, { storageState: SESSION(30) });
  assert.ok(m.notes.some((n) => /session cookie "sess" ends in about (29|30) min/.test(n)), m.notes.join(' | '));
  assert.deepEqual(sc(m, /^2\.2\.[1356] /), ['2.2.1 walk-session-timeout', '2.2.3 walk-session-timing', '2.2.5 walk-session-reauth', '2.2.6 walk-session-warning']);
  assert.ok(!JSON.stringify(m).includes('"v"'), 'no cookie value in the model');
});

test('2.2.1: a session cookie of 30 days, or one with no end: no proposal', async () => {
  const a = (await run({ body: '<p>App</p>' }, { storageState: SESSION(30 * 24 * 60) })).m;
  assert.deepEqual(sc(a, /^2\.2\.[1356] /), []);
  const b = (await run({ body: '<p>App</p>' }, { storageState: SESSION(-1) })).m;
  assert.deepEqual(sc(b, /^2\.2\.[1356] /), []);
  assert.ok(b.notes.some((n) => /no end time/.test(n)), b.notes.join(' | '));
});

const LOGIN = (extra = '') => `<form><label>User <input name=u></label><label>Password <input type=password name=p></label>${extra}<button>Sign in</button></form>`;

test('3.3.8: a sign-in page that blocks paste and shows a puzzle: proposals for 3.3.8 and 3.3.9', async () => {
  const { m } = await run({ body: LOGIN('<canvas aria-label="Type the letters"></canvas><script>document.querySelector("[type=password]").onpaste = (e) => e.preventDefault();</script>') });
  assert.deepEqual(sc(m, /^3\.3\.[89] /), ['3.3.8 walk-signin-paste', '3.3.8 walk-signin-puzzle', '3.3.9 walk-signin-paste-enhanced', '3.3.9 walk-signin-puzzle-enhanced']);
});

test('3.3.8: a plain sign-in page: no proposal, a pass for 3.3.8 and 3.3.9', async () => {
  const { m, s } = await run({ body: LOGIN() });
  assert.deepEqual(sc(m, /^3\.3\.[89] /), []);
  assert.deepEqual(walkRules(m, '3.3.8'), { pass: ['walk-signin-paste', 'walk-signin-puzzle'] });
  assert.deepEqual(walkRules(m, '3.3.9'), { pass: ['walk-signin-paste-enhanced', 'walk-signin-puzzle-enhanced'] });
  assert.deepEqual(s.writes, []);
});

test('3.3.8: with a saved sign-in, the sign-in page is read in a fresh context with no cookies', async () => {
  const signedIn = (req) => /sess=v/.test(req.headers.cookie || '');
  const { m } = await run({ routes: { '/': (req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(page(signedIn(req) ? '<p>App</p>' : LOGIN('<script>document.querySelector("[type=password]").onpaste = (e) => e.preventDefault();</script>')));
  } } }, { storageState: SESSION(30 * 24 * 60) });
  assert.deepEqual(sc(m, /^3\.3\.8 /), ['3.3.8 walk-signin-paste']);
  assert.ok(m.notes.some((n) => /sign-in page read in a fresh context/.test(n)), m.notes.join(' | '));
});

test('the action phase leaves a note of its time per part, with the number of mouse-down tests', async () => {
  const { m } = await run({ body: `<button id=r>Ripple</button><button>Plain</button>
    <script>r.addEventListener('mousedown', () => r.appendChild(document.createElement('span')));</script>` });
  const note = m.notes.find((n) => n.startsWith('Action phase times:'));
  assert.ok(note, m.notes.join(' | '));
  assert.match(note, /mouse down [\d.]+ s \(1 test\)/);
  for (const part of ['reads', 'watch', 'hover', 'presses', 'forms', 'steps', 'keys']) assert.match(note, new RegExp(`${part} [\\d.]+ s`), part);
});

test('opts.trace: the load, the checks and each action part, in order, as each ends', async () => {
  const lines = [];
  await run({ body: '<button>Plain</button>' }, { trace: (l) => lines.push(l) });
  assert.match(lines[0], /^loaded http:\/\/localhost:\d+\/$/);
  assert.match(lines[1], /^checks done [\d.]+ s$/);
  const parts = ['reads', 'watch', 'hover', 'mouse down', 'presses', 'forms', 'steps', 'keys', 'comboboxes'];
  assert.equal(lines.length, 2 + parts.length, lines.join(' | '));
  parts.forEach((p, i) => assert.match(lines[2 + i], new RegExp(`^act ${p} [\\d.]+ s`), lines.join(' | ')));
});

// 2.1.1: a combobox worked by keys only (APG): Down opens the list, Down
// moves, Enter picks. keys: which of these the fixture handles.
const COMBO = (keys) => `<div id=cb role=combobox tabindex=0 aria-expanded=false aria-controls=lb aria-label=Fruit>Apple</div>
<ul id=lb role=listbox hidden><li role=option id=o1>Apple</li><li role=option id=o2>Banana</li><li role=option id=o3>Cherry</li></ul>
<script>let act = 0; const opts = [...lb.children]; const keys = '${keys}';
cb.onkeydown = (e) => {
  const open = cb.getAttribute('aria-expanded') === 'true';
  if (e.key === 'ArrowDown' && keys.includes('down')) {
    e.preventDefault();
    if (!open) { lb.hidden = false; cb.setAttribute('aria-expanded', 'true'); } else act = Math.min(act + 1, opts.length - 1);
    cb.setAttribute('aria-activedescendant', opts[act].id);
  }
  if (e.key === 'Enter' && open && keys.includes('enter')) { cb.textContent = opts[act].textContent; lb.hidden = true; cb.setAttribute('aria-expanded', 'false'); }
};
cb.onclick = () => { lb.hidden = false; cb.setAttribute('aria-expanded', 'true'); };</script>`;

test('2.1.1: a combobox that opens, moves and picks by keys: no proposal, a pass', async () => {
  const { m } = await run({ body: COMBO('down enter') });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.1.1')), []);
  assert.ok(m.checks['2.1.1']?.pass?.includes('walk-combobox-keys'), JSON.stringify(m.checks['2.1.1']));
});

test('2.1.1: a combobox whose list does not open with Down: a proposal', async () => {
  const { m } = await run({ body: COMBO('') });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.1.1')), ['2.1.1 walk-combobox-keys']);
  assert.match(m.proposals.find((x) => x.rule === 'walk-combobox-keys').say, /"Fruit".*Down/);
});

test('2.1.1: a combobox whose option Enter does not choose: a proposal', async () => {
  const { m } = await run({ body: COMBO('down') });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.1.1')), ['2.1.1 walk-combobox-keys']);
  assert.match(m.proposals.find((x) => x.rule === 'walk-combobox-keys').say, /Enter.*"Banana"/);
});

// Several choices: Enter marks the option and the list stays open; the
// field does not show the choice.
const MULTI = (enter) => `<input id=cb role=combobox aria-expanded=false aria-controls=lb aria-label=Fruit>
<ul id=lb role=listbox aria-multiselectable=true hidden><li role=option id=o1 aria-selected=false>Apple</li><li role=option id=o2 aria-selected=false>Banana</li></ul>
<script>let act = -1; const opts = [...lb.children];
const show = (on) => { lb.hidden = !on; cb.setAttribute('aria-expanded', on); };
cb.onkeydown = (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); show(true); act = Math.min(act + 1, 1); cb.setAttribute('aria-activedescendant', opts[act].id); }
  if (e.key === 'Enter' && !lb.hidden) { ${enter} }
};</script>`;
const MARK = "opts[act].setAttribute('aria-selected', opts[act].getAttribute('aria-selected') !== 'true');";

for (const [what, enter] of [['stays open', MARK], ['closes', `${MARK} show(false);`]]) {
  test(`2.1.1: a combobox for several choices whose Enter marks the option and whose list ${what}: no proposal, a pass`, async () => {
    const { m } = await run({ body: MULTI(enter) });
    assert.deepEqual(rules(m).filter((r) => r.startsWith('2.1.1')), []);
    assert.ok(m.checks['2.1.1']?.pass?.includes('walk-combobox-keys'), JSON.stringify(m.checks['2.1.1']));
  });
}

test('2.1.1: a combobox for several choices whose Enter marks nothing: a proposal', async () => {
  const { m } = await run({ body: MULTI('') });
  assert.deepEqual(rules(m).filter((r) => r.startsWith('2.1.1')), ['2.1.1 walk-combobox-keys']);
});

// 2.3.3: what a press moves while reduced motion is asked for.
const DRAWN = (css, js = "b.classList.toggle('on')") => `<style>#b{position:relative;left:0;width:60px;height:40px;background:#ccc}${css}</style><button id=o>Go</button><div id=b>x</div><script>o.onclick = () => { ${js}; };</script>`;
const moves = (m) => (m.proposals || []).filter((p) => p.rule === 'walk-motion-press').map((p) => p.say);

test('2.3.3: a press that slides or spins something although reduced motion is asked for: a proposal', async () => {
  const [slide, spin, script] = await Promise.all([
    run({ body: DRAWN('#b{transition:transform .3s}#b.on{transform:translateX(200px)}') }),
    run({ body: DRAWN('@keyframes s{to{transform:rotate(360deg)}}#b.on{animation:s .4s}') }),
    run({ body: DRAWN('', "b.animate([{ left: '0px' }, { left: '200px' }], 300)") }),
  ]);
  assert.deepEqual(moves(slide.m), ['Pressing "Go" moves div#b (transform, 0.3 s) although reduced motion is asked for (AAA)']);
  assert.deepEqual(moves(spin.m), ['Pressing "Go" moves div#b (transform, 0.4 s) although reduced motion is asked for (AAA)']);
  assert.deepEqual(moves(script.m), ['Pressing "Go" moves div#b (left, 0.3 s) although reduced motion is asked for (AAA)']);
  assert.deepEqual(slide.m.checks['2.3.3'].review, ['walk-motion-press']);
});

test('2.3.3: movement is seen too when the page is so busy that it ends before its start is told; what moved before the press is not', async () => {
  const busy = "requestAnimationFrame(() => setTimeout(() => { const t = performance.now(); while (performance.now() - t < 700); }))";
  const [spin, before] = await Promise.all([
    run({ body: DRAWN('@keyframes s{to{transform:rotate(360deg)}}#b.on{animation:s .3s}', `b.classList.add('on'); ${busy}`) }),
    run({ body: DRAWN('@keyframes s{to{transform:rotate(360deg)}}#b{animation:s 1s infinite}', "b.title = 'x'") }),
  ]);
  assert.equal(moves(spin.m).length, 1);
  assert.deepEqual(moves(before.m), []);
});

test('2.3.3: a press that only changes colours, or stops moving when reduced motion is asked for: a pass', async () => {
  const [fade, glow, kind, brief] = await Promise.all([
    run({ body: DRAWN('#b{transition:background .3s,opacity .3s}#b.on{background:#000;opacity:.5}') }),
    run({ body: DRAWN('@keyframes g{50%{background:#fff}}#b.on{animation:g .4s}') }),
    run({ body: DRAWN('#b{transition:transform .3s}#b.on{transform:translateX(200px)}@media (prefers-reduced-motion:reduce){#b{transition:none}}') }),
    run({ body: DRAWN('#b{transition:transform .01ms}#b.on{transform:translateX(200px)}') }),
  ]);
  for (const { m } of [fade, glow, kind, brief]) {
    assert.deepEqual(moves(m), []);
    assert.deepEqual(m.checks['2.3.3'], { pass: ['walk-motion-press'], fail: [], review: [], na: [] });
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generate } from '../src/generate.js';
import { flat } from './helpers.js';

const FAST = { act: true, views: false, idle: 100, actAfter: 150, actIdle: 800, actHover: 150, actKeys: '', actWatch: 0, actSignIn: 500 };
const run = async (body) => {
  const srv = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><html lang="en"><title>T</title><main><h1>T</h1>${body}</main></html>`); });
  await new Promise((r) => srv.listen(0, r));
  try { return await generate(`http://localhost:${srv.address().port}/`, FAST); } finally { srv.closeAllConnections?.(); srv.close(); }
};
const gaps = (m) => flat(m).flatMap((n) => (n.gaps || []).map(([why, sc]) => ({ on: n.name, sc, why })));
const LOW = 'style="color:#bbb;background:#fff"';

test('a dialog that a press opened is read by axe-core: its field with no label is a gap on the button', async () => {
  const m = await run(`<button id=o>Open</button><dialog id=d aria-label=Hi><input id=f><button id=c>Close</button></dialog>
    <script>o.onclick = () => d.showModal(); c.onclick = () => d.close();</script>`);
  const g = gaps(m).filter((x) => x.sc === '4.1.2');
  assert.equal(g.length, 1, JSON.stringify(gaps(m)));
  assert.equal(g[0].on, 'Open');
  assert.match(g[0].why, /^In what "Open" opens, on input#f: /);
  assert.ok(m.checks['4.1.2'].fail.includes('label'));
  assert.equal(m.levels['4.1.2'], 'A');
  assert.ok(m.notes.some((n) => /^axe-core also read what 1 press\(es\) opened/.test(n)), m.notes.join('; '));
});

test('a menu with aria-expanded, and a combobox list: their colours are read', async () => {
  const m = await run(`<button id=b aria-haspopup=menu aria-expanded=false aria-controls=mn>More</button>
    <div id=mn role=menu hidden><div role=menuitem tabindex=-1 ${LOW}>Rename</div></div>
    <input id=cb role=combobox aria-label=Org aria-expanded=false aria-controls=lb aria-autocomplete=list>
    <ul id=lb role=listbox aria-label=Orgs hidden><li role=option id=o1 ${LOW}>first</li><li role=option id=o2 ${LOW}>second</li></ul>
    <script>b.onclick = () => { mn.hidden = !mn.hidden; b.setAttribute('aria-expanded', String(!mn.hidden)); };
    let i = -1; cb.onkeydown = (e) => { if (e.key === 'ArrowDown') { if (lb.hidden) { lb.hidden = false; cb.setAttribute('aria-expanded', 'true'); } else { i = Math.min(1, i + 1); cb.setAttribute('aria-activedescendant', 'o' + (i + 1)); } }
      if (e.key === 'Enter' && i >= 0) { cb.value = lb.children[i].textContent; lb.hidden = true; cb.setAttribute('aria-expanded', 'false'); } };</script>`);
  const low = gaps(m).filter((x) => x.sc === '1.4.3');
  assert.deepEqual([...new Set(low.map((x) => x.on))].sort(), ['More', 'Org'], JSON.stringify(low));
  assert.ok(m.checks['1.4.3'].fail.includes('color-contrast'));
});

test('opened content with nothing wrong adds no gap; a press that opens nothing is not read', async () => {
  const good = await run(`<button id=o>Open</button><dialog id=d aria-label=Hi><p>Fine</p><button id=c>Close</button></dialog>
    <script>o.onclick = () => d.showModal(); c.onclick = () => d.close();</script>`);
  assert.deepEqual(gaps(good), []);
  const none = await run('<button>Nothing</button>');
  assert.ok(!none.notes.some((n) => n.startsWith('axe-core also read')));
});

// A list drawn over the page. Its small button is 17 px from a control of
// the page, of which the list covers all but a sliver, or nothing.
const SMALL = (covered) => `<button id=b aria-haspopup=menu aria-expanded=false aria-controls=mn style="width:100px;height:30px">More</button>
  <div style="position:relative;height:200px">
  <button aria-label=Under style="position:absolute;left:${covered ? 95 : 84}px;top:20px;width:14px;height:14px;padding:0;border:0"></button>
  <div id=mn role=menu hidden style="position:absolute;left:100px;top:0;width:200px;height:150px;background:#fff;z-index:2">
    <button role=menuitem aria-label=Pin style="position:absolute;left:${covered ? 12 : 1}px;top:20px;width:14px;height:14px;padding:0;border:0"></button></div></div>
  <script>b.onclick = () => { mn.hidden = !mn.hidden; b.setAttribute('aria-expanded', String(!mn.hidden)); };</script>`;
const small = (m) => gaps(m).filter((x) => x.sc === '2.5.8' && x.why.startsWith('In what "More" opens'));

test('2.5.8: a small target close only to a control under the opened list: no gap', async () => {
  const m = await run(SMALL(true));
  assert.deepEqual(small(m), []);
  assert.ok(!m.checks['2.5.8']?.fail.includes('target-size'));
});

test('2.5.8: the same with a message that lies over most of both', async () => {
  const over = (covered) => SMALL(covered).replace('id=mn', 'style="position:absolute;left:0;top:0;width:300px;height:30px;background:#333;z-index:3" class=note></div><div id=mn');
  const [under, beside] = await Promise.all([run(over(true)), run(over(false))]);
  assert.deepEqual(small(under), []);
  assert.equal(small(beside).length, 1);
});

test('2.5.8: a small target close to a control beside the opened list: a gap', async () => {
  assert.equal(small(await run(SMALL(false))).length, 1);
});

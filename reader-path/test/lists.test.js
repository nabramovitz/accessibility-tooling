import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generate } from '../src/generate.js';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture } from './helpers.js';

const note = (m, start) => m.notes.find((n) => n.startsWith(start));
const LONG = '1.4.8 lines over 80 characters: ';
const TIGHT = '1.4.8 line height under 1.5: ';
const JUSTIFIED = '1.4.8 justified text: ';
const WIDE = '1.4.5, 1.4.9 raster images more than 3 times as wide as high: ';
const BACK = '1.4.5, 1.4.9 background images on elements with no text: ';

test('a long line: counted and named in its own note, row in review', async () => {
  const m = await generate(fixture('lists/long.html'));
  assert.match(note(m, LONG), /^1\.4\.8 lines over 80 characters: 1 text block: p#long \(about \d+ characters a line\)$/);
  assert.equal(note(m, TIGHT), `${TIGHT}none`);
  assert.equal(note(m, JUSTIFIED), `${JUSTIFIED}none`);
  assert.deepEqual(m.checks['1.4.8'].review, ['list-text']);
  assert.deepEqual(m.checks['1.4.8'].fail, []);
  assert.deepEqual(m.checks['1.4.8'].pass, []);
});

test('a tight line height: counted, named, with the line height', async () => {
  const m = await generate(fixture('lists/tight.html'));
  assert.match(note(m, TIGHT), /^1\.4\.8 line height under 1\.5: 1 text block: p#tight \(line height 1\.\d+\)$/);
});

test('blocks of one kind are grouped, the largest group first, with the range of values', async () => {
  const m = await generate(fixture('lists/tight-many.html'));
  assert.equal(note(m, TIGHT), `${TIGHT}4 text blocks: p.cell ×3 (line height 1.2), p#one (line height 1.3)`);
});

test('justified text: counted and named', async () => {
  const m = await generate(fixture('lists/justified.html'));
  assert.equal(note(m, JUSTIFIED), `${JUSTIFIED}1 text block: p#just`);
});

test('wide raster images, thin ones too, with their size; a square image and an svg are not', async () => {
  const m = await generate(fixture('lists/banner.html'));
  assert.equal(note(m, WIDE), `${WIDE}2 images: img#banner (400 × 50 px), img#thin (400 × 4 px)`);
  assert.deepEqual(m.checks['1.4.5'].review, ['list-images']);
  assert.deepEqual(m.checks['1.4.9'].review, ['list-images-enhanced']);
  assert.deepEqual(m.checks['1.4.5'].fail, []);
});

test('a background image on a box with no text: named; a box with text is not', async () => {
  const m = await generate(fixture('lists/background.html'));
  assert.equal(note(m, BACK), `${BACK}1 element: div#bg`);
});

test('a page with none of these: the notes say none, and the rows pass', async () => {
  const m = await generate(fixture('lists/none.html'));
  for (const start of [LONG, TIGHT, JUSTIFIED, WIDE, BACK]) assert.equal(note(m, start), `${start}none`);
  for (const sc of ['1.4.8', '1.4.5', '1.4.9', '2.3.2', '2.4.10', '3.3.5']) {
    assert.deepEqual(m.checks[sc].review, [], sc);
    assert.equal(m.checks[sc].pass.length, 1, sc);
    assert.deepEqual((m.proposals ?? []).filter((x) => x.sc === sc), [], sc);
  }
});

test('views: false leaves the lists out', async () => {
  const m = await generate(fixture('lists/long.html'), { views: false });
  assert.equal(note(m, LONG), undefined);
  assert.ok(!m.checks['1.4.8']?.review.includes('list-text'));
});

const read = (body, opts) => {
  const f = join(mkdtempSync(join(tmpdir(), 'reader-path-')), 'p.html');
  writeFileSync(f, `<!doctype html><html lang="en"><meta charset="utf-8"><title>T</title><style>body{font:16px/1.6 sans-serif}p{max-width:500px}</style><main><h1>T</h1>${body}</main></html>`);
  return generate(pathToFileURL(f).href, opts);
};
const asked = (m, sc) => (m.proposals ?? []).filter((x) => x.sc === sc).map((x) => x.say);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('1.4.8: one question for each measure that found something', async () => {
  const m = await generate(fixture('lists/tight-many.html'));
  assert.deepEqual(asked(m, '1.4.8'), ['Line height under 1.5: 4 text blocks: p.cell ×3 (line height 1.2), p#one (line height 1.3) (AAA)']);
});

test('1.4.5 and 1.4.9: a question for each picture that can hold text, square ones too; not for a small one or an svg', async () => {
  const m = await read(`<img class=logo alt=A width=64 height=64 src="${PNG}"><img class=dot alt=B width=12 height=12 src="${PNG}">
    <img alt=C width=64 height=64 src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E">
    <div style="width:20px;height:20px;background:url(&quot;data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E&quot;)"></div>`);
  for (const sc of ['1.4.5', '1.4.9']) {
    assert.equal(asked(m, sc).length, 1, asked(m, sc).join());
    assert.match(asked(m, sc)[0], /^Is there text in the picture img\.logo \(64 × 64 px\)\?/);
    assert.deepEqual(m.checks[sc].review, [sc === '1.4.5' ? 'list-images' : 'list-images-enhanced']);
  }
});

test('2.3.2: a picture that changes more than 6 times in a second is asked about; a slow blink is not', async () => {
  const box = (s, n) => `<style>@keyframes f{50%{background:#fff}}i{display:block;width:200px;height:200px;background:#000;animation:f ${s}s steps(1) ${n}}</style><i></i>`;
  const [fast, slow] = await Promise.all([read(box(0.2, 'infinite')), read(box(1, 'infinite'))]);
  assert.match(asked(fast, '2.3.2')[0], /^With no action the picture changed \d+ times in a second \(i\)/);
  assert.deepEqual(asked(slow, '2.3.2'), []);
  assert.deepEqual(slow.checks['2.3.2'].pass, ['list-flash']);
});

test('2.4.10: a long text with no heading in it is asked about; the same with headings is not', async () => {
  const p = `<p>${'Some words that go on for a while. '.repeat(12)}</p>`;
  const [long, parts] = await Promise.all([read(p.repeat(6)), read(`${p.repeat(2)}<h2>More</h2>${p.repeat(2)}<h2>Last</h2>${p.repeat(2)}`)]);
  assert.match(asked(long, '2.4.10')[0], /^About \d+ characters of text with no heading between, from "Some words that go on/);
  assert.deepEqual(asked(parts, '2.4.10'), []);
});

test('3.3.5: a field with only a label is asked about; one with a hint, a search field and a checkbox are not', async () => {
  const m = await read(`<label>Port <input></label><label>Host <input aria-describedby=h></label><span id=h>Such as example.com</span>
    <label>Zone <input title="Two letters"></label><label>Find <input type=search></label><label><input type=checkbox> On</label><label>Gone <input aria-describedby=nowhere></label>`);
  assert.deepEqual(asked(m, '3.3.5').map((x) => x.split(' has ')[0]), ['The field "Port"', 'The field "Gone"']);
});

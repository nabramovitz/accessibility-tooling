import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEvidence, readEvidence } from '../src/evidence.js';

const page = (over = {}) => ({ checks: { '2.4.3': { pass: ['walk-focus-return'], fail: [], review: [], na: [] } }, proposals: [], ...over });
const row = (notes = 'Read on 1.0.', level = 'supports', num = '2.4.3') => ({ num, components: [{ name: 'web', adherence: { level, notes } }] });
const lost = { key: 'walk-focus-lost|button|Save|', sc: '2.4.3', rule: 'walk-focus-lost', say: 'After "Save" focus is lost to the page body' };

test('the first run keeps the evidence of each answer and asks nothing', () => {
  const { rows, changed } = checkEvidence([page()], [row()], {});
  assert.deepEqual(changed, []);
  assert.deepEqual(rows['2.4.3'].evidence, { rules: { 'walk-focus-return': 'pass' }, proposals: [] });
});

test('the same evidence: nothing is asked, also with more pages', () => {
  const { rows } = checkEvidence([page()], [row()], {});
  assert.deepEqual(checkEvidence([page(), page()], [row()], rows).changed, []);
});

test('a rule with another result, and a new proposal: the row is asked again and says why, each run until it is answered', () => {
  const { rows } = checkEvidence([page()], [row()], {});
  const now = [page(), page({ checks: { '2.4.3': { pass: [], fail: ['walk-focus-return'], review: [], na: [] } }, proposals: [lost] })];
  const again = checkEvidence(now, [row()], rows);
  assert.deepEqual(again.changed, ['base row 2.4.3: answer it again, its evidence changed: walk-focus-return was pass, now fail; 1 new proposal: After "Save" focus is lost to the page body']);
  assert.deepEqual(again.rows, rows);
  assert.equal(checkEvidence(now, [row()], again.rows).changed.length, 1);
  // Answered again: a changed note or level takes the evidence as it is now.
  const answered = checkEvidence(now, [row('Read on 1.1.')], again.rows);
  assert.deepEqual(answered.changed, []);
  assert.equal(answered.rows['2.4.3'].evidence.rules['walk-focus-return'], 'fail');
  assert.deepEqual(checkEvidence(now, [row('Read on 1.1.')], answered.rows).changed, []);
});

test('a proposal that is gone asks nothing; a rule that no longer fails does', () => {
  const failing = [page({ checks: { '2.4.3': { pass: [], fail: ['a'], review: [], na: [] } }, proposals: [lost] })];
  const { rows } = checkEvidence(failing, [row()], {});
  assert.deepEqual(checkEvidence([{ ...failing[0], proposals: [] }], [row()], rows).changed, []);
  const { changed } = checkEvidence([page({ checks: { '2.4.3': { pass: ['a'], fail: [], review: [], na: [] } } })], [row()], rows);
  assert.match(changed[0], /a was fail, now pass$/);
});

test('an answer that says there is no media is asked again when a page has some', () => {
  const none = row('No audio or video.', 'not-applicable', '1.2.1');
  const { rows } = checkEvidence([{ checks: {}, media: { video: 0 } }], [none], {});
  assert.equal(rows['1.2.1'].evidence.media, false);
  assert.match(checkEvidence([{ checks: {}, media: { video: 1 } }], [none], rows).changed[0], /media elements: none before, some now$/);
});

test('an answer that is no longer in the base leaves the file', () => {
  const { rows } = checkEvidence([page()], [row()], {});
  assert.deepEqual(checkEvidence([page()], [], rows).rows, {});
});

test('an evidence file is read, and anything else stops with the reason', () => {
  assert.deepEqual(readEvidence('{"version":1,"rows":{}}'), {});
  assert.throws(() => readEvidence('nope'), /not an evidence file \(not JSON\)/);
  assert.throws(() => readEvidence('{"version":2,"rows":{}}'), /not version 1/);
  assert.throws(() => readEvidence('{"version":1,"rows":[]}'), /no rows/);
});

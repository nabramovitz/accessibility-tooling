import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generate } from '../src/generate.js';
import { fixture } from './helpers.js';

const found = (m, rule) => (m.proposals || []).filter((p) => p.rule === rule).map((p) => p.key.split('|')[2]);

test('high contrast: focus drawn as a shadow only, and an icon drawn as a background, are found', async () => {
  const m = await generate(fixture('forced/shadow.html'));
  assert.deepEqual(found(m, 'view-forced-focus'), ['Shadow only']);
  assert.deepEqual(found(m, 'view-forced-lost'), ['Lost icon']);
  assert.ok(m.checks['302.2'].review.includes('view-forced-focus'));
  assert.ok(m.checks['302.2'].review.includes('view-forced-lost'));
  // The same page in its own colours is not a 2.4.7 finding.
  assert.ok(m.checks['2.4.7'].pass.includes('focus-visible'));
});

test('high contrast: a page that keeps its outlines passes with nothing for a person', async () => {
  const m = await generate(fixture('forced/good.html'));
  assert.deepEqual(m.checks['302.2'], { pass: ['view-forced-focus', 'view-forced-lost'], fail: [], review: [], na: [] });
  assert.deepEqual((m.proposals || []).filter((p) => p.rule.startsWith('view-forced')), []);
});

test('high contrast: a button that is hidden until it has focus is not lost; an icon that is gone is, with its outline inside', async () => {
  const m = await generate(fixture('forced/reveal.html'));
  assert.deepEqual(found(m, 'view-forced-lost'), ['Lost icon']);
});

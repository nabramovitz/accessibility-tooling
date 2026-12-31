import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { loadCatalog } from '../src/acr.js';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));
const fx = (n) => fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url));
const FAIL = fx('model-fail.json');
const PASS = fx('model-pass.json');
const tmp = () => mkdtempSync(join(tmpdir(), 'reader-path-'));

async function acr(args, out = join(tmp(), 'r.yaml')) {
  const r = await run('node', [CLI, 'acr', ...args, '--out', out]);
  return { stdout: r.stdout, report: yaml.load(readFileSync(out, 'utf8')), text: readFileSync(out, 'utf8') };
}
const row = (report, chapter, num) => report.chapters[chapter].criteria.find((r) => r.num === num);
const AA = 'success_criteria_level_aa';

test('two models give a report that loads, with catalog nums and levels', async () => {
  const { report } = await acr([FAIL, PASS]);
  const catalog = loadCatalog();
  const nums = new Set(catalog.chapters.flatMap((c) => c.criteria.map((x) => String(x.id))));
  const terms = new Set(catalog.terms.map((x) => x.id));
  assert.equal(report.catalog, '2.5-edition-wcag-2.2-508-en');
  assert.match(report.report_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(report.evaluation_methods_used, /reader-path 0\.1\.0.*axe-core \d+\.\d+\.\d+.*chromium 140.*2 page/s);
  const rows = Object.values(report.chapters).flatMap((c) => c.criteria);
  assert.ok(report.evaluation_methods_used.includes(`axe-core ${createRequire(import.meta.url)('axe-core/package.json').version} `));
  assert.deepEqual(Object.keys(report.chapters), catalog.chapters.map((c) => c.id).filter((id) => id in report.chapters));
  assert.ok(rows.length > 80);
  for (const r of rows) {
    assert.ok(nums.has(r.num), r.num);
    assert.ok(terms.has(r.components[0].adherence.level), r.num);
  }
  assert.equal(row(report, AA, '1.4.3').components[0].adherence.level, 'partially-supports');
  assert.equal(row(report, 'success_criteria_level_a', '1.1.1').components[0].adherence.level, 'supports');
});

test('a title with YAML syntax reads back the same', async () => {
  const { report } = await acr([FAIL]);
  const notes = row(report, AA, '1.4.3').components[0].adherence.notes;
  assert.ok(notes.split('\n\n').includes('https://x.test/bad: \\- \\[x\\]: \\#y \\| z: Contrast is too low'));
});

test('without --base: placeholders and a line to fill them', async () => {
  const { report, stdout } = await acr([PASS]);
  assert.equal(report.title, 'Accessibility Conformance Report (draft)');
  assert.equal(report.product.name, 'PRODUCT NAME');
  assert.equal(report.author.email, 'AUTHOR EMAIL');
  assert.match(stdout, /fill title, product\.name and author\.email/);
  assert.match(stdout, /wrote .*r\.yaml/);
  assert.match(stdout, /\d+ A and AA rows still not-evaluated \(a report cannot be published with them\)/);
});

test('the printed count matches the not-evaluated A and AA rows', async () => {
  const { report, stdout } = await acr([PASS]);
  const n = ['success_criteria_level_a', AA].flatMap((c) => report.chapters[c].criteria)
    .filter((r) => r.components[0].adherence.level === 'not-evaluated').length;
  assert.ok(n > 0);
  assert.ok(stdout.includes(`${n} A and AA rows still not-evaluated`));
});

test('base rows win, and a contradiction is printed', async () => {
  const { report, stdout } = await acr([FAIL, '--base', fx('acr-base.yaml')]);
  assert.equal(report.title, 'Example product ACR');
  assert.equal(report.product.name, 'Example');
  assert.doesNotMatch(stdout, /fill title/);
  const r = row(report, AA, '1.4.3');
  assert.equal(r.components[0].adherence.level, 'supports');
  assert.equal(r.components[0].adherence.notes, 'Checked by hand.');
  assert.ok(stdout.split('\n').includes('base row 1.4.3: supports; new evidence: partially-supports'));
  assert.equal(report.chapters[AA].notes, 'Kept as is.');
  assert.equal(report.chapters.hardware.criteria[0].num, '402');
  assert.ok(report.chapters[AA].criteria.length > 5);
});

test('no contradiction line when the evidence agrees', async () => {
  const { stdout } = await acr([PASS, '--base', fx('acr-base.yaml')]);
  assert.doesNotMatch(stdout, /new evidence/);
});

test('a base evaluation_methods_used is kept', async () => {
  const base = join(tmp(), 'b.yaml');
  writeFileSync(base, 'title: T\nproduct: { name: P }\nauthor: { email: a@b.test }\nevaluation_methods_used: By hand.\n');
  const { report } = await acr([PASS, '--base', base]);
  assert.equal(report.evaluation_methods_used, 'By hand.');
});

test('a model without checks stops the command', async () => {
  const old = fx('model-old.json');
  await assert.rejects(run('node', [CLI, 'acr', old, '--out', join(tmp(), 'r.yaml')]), (e) => {
    assert.equal(e.code, 1);
    assert.equal(e.stderr.trim(), `reader-path: model has no checks; run reader-path again: ${old}`);
    return true;
  });
});

test('acr needs a model and --out', async () => {
  await assert.rejects(run('node', [CLI, 'acr', PASS]), (e) => e.code === 1 && /reader-path acr <model/.test(e.stderr));
  await assert.rejects(run('node', [CLI, 'acr', '--out', join(tmp(), 'r.yaml')]), (e) => e.code === 1 && /reader-path acr <model/.test(e.stderr));
});

const fails = (args, message) => assert.rejects(run('node', [CLI, 'acr', ...args]), (e) => {
  assert.equal(e.code, 1);
  assert.equal(e.stderr.trim(), message);
  return true;
});
const file = (text, name = 'b.yaml') => {
  const p = join(tmp(), name);
  writeFileSync(p, text);
  return p;
};

test('a base that is not a mapping stops the command', async () => {
  const b = file('- a\n- b\n');
  await fails([PASS, '--base', b, '--out', join(tmp(), 'r.yaml')], `reader-path: base is not a YAML mapping: ${b}`);
  const s = file('just text\n');
  await fails([PASS, '--base', s, '--out', join(tmp(), 'r.yaml')], `reader-path: base is not a YAML mapping: ${s}`);
});

test('an empty base gets the placeholders and the fill line', async () => {
  const { report, stdout } = await acr([PASS, '--base', file('')]);
  assert.equal(report.product.name, 'PRODUCT NAME');
  assert.match(stdout, /fill title, product\.name and author\.email/);
});

test('a chapter whose criteria is not a list stops the command', async () => {
  const b = file('chapters:\n  success_criteria_level_a:\n    criteria: nope\n');
  await fails([PASS, '--base', b, '--out', join(tmp(), 'r.yaml')], `reader-path: criteria is not a list: success_criteria_level_a in ${b}`);
});

test('two base rows with one num stop the command', async () => {
  const row = '      - num: 1.1.1\n        components: []\n';
  const b = file(`chapters:\n  success_criteria_level_a:\n    criteria:\n${row}${row}`);
  await fails([PASS, '--base', b, '--out', join(tmp(), 'r.yaml')], 'reader-path: base has two rows for 1.1.1 in success_criteria_level_a');
});

test('a model file that is not a model stops the command without echoing it', async () => {
  const bad = file('secret text', 'm.json');
  await fails([bad, '--out', join(tmp(), 'r.yaml')], `reader-path: not a model file: ${bad}`);
  const list = file('[1]', 'n.json');
  await fails([list, '--out', join(tmp(), 'r.yaml')], `reader-path: not a model file: ${list}`);
});

test('--out in a new directory is made', async () => {
  const out = join(tmp(), 'a', 'b', 'r.yaml');
  await acr([PASS], out);
  assert.ok(existsSync(out));
});

test('the usage error shows both forms', async () => {
  await assert.rejects(run('node', [CLI]), (e) => e.code === 1 && /reader-path <url>[\s\S]*reader-path acr <model\.json>/.test(e.stderr));
});

test('the count of supports rows from automated rules is printed', async () => {
  const { report, stdout } = await acr([PASS]);
  const n = ['success_criteria_level_a', AA, 'success_criteria_level_aaa'].flatMap((c) => report.chapters[c].criteria)
    .filter((r) => r.num !== '4.1.1' && r.components[0].adherence.level === 'supports').length;
  assert.ok(n > 0);
  assert.ok(stdout.split('\n').includes(`${n} rows proposed supports from automated rules only; a person confirms them`));
});

test('a model where axe-core did not run, or did not check a frame, is named', async () => {
  const m = JSON.parse(readFileSync(PASS, 'utf8'));
  const broken = file(JSON.stringify({ ...m, notes: ['axe-core did not run: x is not defined'] }), 'broken.json');
  const framed = file(JSON.stringify({ ...m, notes: ['axe not added to frame: https://x.test/f'] }), 'framed.json');
  const { stdout } = await acr([broken, framed, PASS]);
  const out = stdout.split('\n');
  assert.ok(out.includes(`${broken}: axe-core did not run on this page; its rows need a person`));
  assert.ok(out.includes(`${framed}: axe-core did not check a frame on this page; its rows need a person`));
  assert.ok(!stdout.includes(`${broken}: axe-core did not check`));
  assert.ok(!stdout.includes(`${framed}: axe-core did not run`));
  assert.ok(!stdout.includes(`${PASS}:`));
});

test('chapter 3 rows use the base WCAG rows; base chapter 3 rows win', async () => {
  const r = (num, level) => `      - num: ${num}\n        components:\n          - name: web\n            adherence:\n              level: ${level}\n              notes: By hand.\n`;
  const fpc = '      - num: \'302.8\'\n        components:\n          - name: none\n            adherence:\n              level: supports\n              notes: By hand.\n';
  const b = file(`title: T\nchapters:\n  success_criteria_level_a:\n    criteria:\n${r('2.1.2', 'does-not-support')}`
    + `  functional_performance_criteria:\n    criteria:\n${fpc}`);
  const { report } = await acr([PASS, '--base', b]);
  const at = (num) => row(report, 'functional_performance_criteria', num).components[0].adherence;
  assert.equal(at('302.7').level, 'does-not-support');
  assert.ok(at('302.7').notes.includes('2.1.2 does-not-support'));
  assert.equal(at('302.8').level, 'supports');
  assert.equal(at('302.8').notes, 'By hand.');
  const up = file(`title: T\nchapters:\n  success_criteria_level_aa:\n    criteria:\n${r('1.4.3', 'supports')}${r('1.4.4', 'supports')}`
    + `${r('1.4.10', 'supports')}${r('2.4.7', 'supports')}${r('2.4.11', 'supports')}\n  success_criteria_level_a:\n    criteria:\n`
    + `${r('1.4.1', 'supports')}`);
  const { report: better } = await acr([PASS, '--base', up]);
  const n = row(better, 'functional_performance_criteria', '302.2').components[0].adherence.notes;
  assert.ok(n.includes('1.4.4 supports, 1.4.10 supports'));
});

test('unquoted dates and nums in a base are written back as strings', async () => {
  const b = file('title: T\nlast_modified_date: 2026-11-01\nchapters:\n  functional_performance_criteria:\n    criteria:\n'
    + '      - num: 302.6\n        components:\n          - name: none\n            adherence:\n              level: supports\n              notes: By hand.\n'
    + '  hardware:\n    criteria:\n      - num: 402\n        components: []\n');
  const { report, text } = await acr([PASS, '--base', b]);
  assert.equal(report.last_modified_date, '2026-11-01');
  const r = row(report, 'functional_performance_criteria', '302.6');
  assert.equal(r.components[0].adherence.notes, 'By hand.');
  assert.equal(report.chapters.functional_performance_criteria.criteria.filter((x) => x.num === '302.6').length, 1);
  assert.equal(report.chapters.hardware.criteria[0].num, '402');
  for (const c of Object.values(report.chapters)) for (const x of c.criteria) assert.equal(typeof x.num, 'string', String(x.num));
  assert.doesNotMatch(text, /T00:00:00/);
});

test('a criteria row that is not a mapping stops the command', async () => {
  const b = file('chapters:\n  success_criteria_level_a:\n    criteria:\n      - null\n');
  await fails([PASS, '--base', b, '--out', join(tmp(), 'r.yaml')], `reader-path: criteria row is not a mapping: success_criteria_level_a in ${b}`);
  const s = file('chapters:\n  success_criteria_level_a:\n    criteria:\n      - 1.1.1\n');
  await fails([PASS, '--base', s, '--out', join(tmp(), 'r.yaml')], `reader-path: criteria row is not a mapping: success_criteria_level_a in ${s}`);
});

test('chapters that is not a mapping stops the command', async () => {
  const b = file('chapters: text\n');
  await fails([PASS, '--base', b, '--out', join(tmp(), 'r.yaml')], `reader-path: chapters is not a mapping: ${b}`);
  const l = file('chapters: [a]\n');
  await fails([PASS, '--base', l, '--out', join(tmp(), 'r.yaml')], `reader-path: chapters is not a mapping: ${l}`);
});

test('a model file that cannot be read stops the command', async () => {
  const gone = join(tmp(), 'gone.json');
  await fails([gone, '--out', join(tmp(), 'r.yaml')], `reader-path: cannot read ${gone}`);
});

test('a model given twice counts once', async () => {
  const { report } = await acr([PASS, relative(process.cwd(), PASS)]);
  assert.match(report.evaluation_methods_used, /on 1 page\(s\)/);
});

test('one row is "1 row"', async () => {
  const one = file(JSON.stringify({ ...JSON.parse(readFileSync(PASS, 'utf8')), checks: { '1.1.1': { pass: ['image-alt'], fail: [], review: [], na: [] } } }), 'one.json');
  const { stdout } = await acr([one]);
  assert.ok(stdout.split('\n').includes('1 row proposed supports from automated rules only; a person confirms them'));
});

test('a chapter that is not a mapping stops the command', async () => {
  const b = file('chapters:\n  success_criteria_level_a: text\n');
  await fails([PASS, '--base', b, '--out', join(tmp(), 'r.yaml')], `reader-path: chapter is not a mapping: success_criteria_level_a in ${b}`);
  const h = file('chapters:\n  hardware: [a]\n');
  await fails([PASS, '--base', h, '--out', join(tmp(), 'r.yaml')], `reader-path: chapter is not a mapping: hardware in ${h}`);
});

test('two models get the run rows: the same title on both is a 2.4.2 gap', async () => {
  const { report } = await acr([FAIL, PASS]);
  const r = row(report, 'success_criteria_level_a', '2.4.2');
  assert.equal(r.components[0].adherence.level, 'partially-supports');
  assert.ok(r.components[0].adherence.notes.includes('Every page has the same title'));
  assert.ok(r.components[0].adherence.notes.includes('run-title'));
});

test('one model gets no run rows', async () => {
  const { report } = await acr([PASS]);
  assert.ok(!row(report, 'success_criteria_level_a', '2.4.2').components[0].adherence.notes.includes('run-title'));
});

test('--decisions applies a person\'s verdicts and prints the stale ones', async () => {
  const m = JSON.parse(readFileSync(PASS, 'utf8'));
  m.shape = 'ok';
  m.proposals = [{ key: 'k1', sc: '2.4.4', rule: 'text-link', node: m.root.id, say: 'Two links named More go to different pages', propose: null }];
  const model = file(JSON.stringify(m), 'model.json');
  const decided = [
    { page: 'ok', key: 'k1', verdict: 'defect', note: '', by: 'Norm', date: '2026-11-12' },
    { page: null, key: 'gone', verdict: 'fine', note: '', by: 'Norm', date: '2026-11-12' },
  ];
  const { report, stdout } = await acr([model, '--decisions', file(JSON.stringify({ version: 1, decided }), 'd.json')]);
  assert.equal(row(report, 'success_criteria_level_a', '2.4.4').components[0].adherence.level, 'partially-supports');
  assert.match(stdout, /^stale decision \(no proposal has its key\): every page: gone$/m);
});

test('a decisions file that is not one stops the command', async () => {
  const d = file('{"version":1}', 'd.json');
  await fails([PASS, '--decisions', d, '--out', join(tmp(), 'r.yaml')], `reader-path: not a decisions file (no decided list): ${d}`);
});

// Each run is one user's pages. Two users can see different navigation
// (a role sees more tabs), which 3.2.3 does not judge: the run checks
// compare pages within a run, never across runs.
test('acr runs the cross-page checks within each run, not across runs', async () => {
  const dir = tmp();
  const write = (runName, slug, items) => {
    const f = join(dir, runName, 'pages', slug, 'model.json');
    mkdirSync(dirname(f), { recursive: true });
    const nav = { role: 'navigation', lm: 'navigation', name: 'Main', c: items.map((n) => ({ role: 'link', name: n })) };
    writeFileSync(f, JSON.stringify({ checks: {}, url: `https://x.test/${slug}`, finalUrl: `https://x.test/${slug}`, title: slug, root: { role: 'RootWebArea', name: slug, c: [nav, { role: 'main', lm: 'main', c: [] }] } }));
    return f;
  };
  const files = [
    write('admin', 'home', ['Home', 'Apps', 'Admin']), write('admin', 'apps', ['Home', 'Apps', 'Admin']),
    write('dev', 'home', ['Apps', 'Home']), write('dev', 'apps', ['Apps', 'Home']),
  ];
  const { report } = await acr(files);
  assert.equal(row(report, AA, '3.2.3').components[0].adherence.level, 'supports');
});


test('--evidence: kept on the first run, and a row whose evidence changed is named on the next', async () => {
  const f = join(tmp(), 'new', 'evidence.json');
  const args = ['--base', fx('acr-base.yaml'), '--evidence', f];
  const first = await acr([PASS, ...args]);
  assert.match(first.stdout, /^0 of 1 answers rest on evidence that changed$/m);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(f, 'utf8')).rows), ['1.4.3']);
  const kept = readFileSync(f, 'utf8');
  const next = await acr([FAIL, ...args]);
  assert.match(next.stdout, /^base row 1\.4\.3: answer it again, its evidence changed: /m);
  assert.match(next.stdout, /^1 of 1 answers rest on evidence that changed$/m);
  assert.equal(readFileSync(f, 'utf8'), kept);
});

test('--evidence without --base, or a file that is not one, stops the command', async () => {
  const f = join(tmp(), 'e.json');
  await fails([PASS, '--evidence', f, '--out', join(tmp(), 'r.yaml')], 'reader-path: --evidence needs --base: it is about the answers in that file');
  writeFileSync(f, '[]');
  await fails([PASS, '--base', fx('acr-base.yaml'), '--evidence', f, '--out', join(tmp(), 'r.yaml')], `reader-path: not an evidence file (not version 1): ${f}`);
});

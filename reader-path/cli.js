#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { findBun, runBun } from './src/bun.js';

// Under Node.js, when `bun --version` works, this file runs itself again
// with Bun and exits as that run exits. That run gets one argument, the
// token below, and the real arguments as JSON in READER_PATH_ARGV, so no
// shell reads them on the way. Only a Bun run with the token as its one
// argument reads the variable, and a run with the token does not look
// for Bun again. Any other READER_PATH_ARGV is dropped.
const ARGV = 'READER_PATH_ARGV';
const TOKEN = '--args-from-env';
const argv = process.argv.slice(2);
const token = argv.length === 1 && argv[0] === TOKEN;
const passed = process.versions.bun && token ? process.env[ARGV] : undefined;
delete process.env[ARGV];

if (!process.versions.bun && !token) {
  const bun = findBun();
  if (bun) {
    // Ctrl+C reaches both runs. This one waits for the Bun run to close
    // its browser, then exits as it did.
    const wait = () => {};
    process.on('SIGINT', wait);
    process.on('SIGTERM', wait);
    const r = runBun(bun, [fileURLToPath(import.meta.url), TOKEN], {
      stdio: 'inherit',
      env: { ...process.env, [ARGV]: JSON.stringify(argv) },
    });
    process.off('SIGINT', wait);
    process.off('SIGTERM', wait);
    if (!r.error) {
      if (r.signal) process.kill(process.pid, r.signal);
      process.exit(r.status ?? 1);
    }
  }
}

const USAGE = 'usage: reader-path <url> [--out <dir>] [--storage-state <file>] [--ignore-https-errors]'
  + ' [--wait-for <selector>] [--idle <ms>] [--settle <ms>] [--no-views] [--act] [--allow-post <path>]... [--not-page <text>]... [--trace]\n'
  + '       reader-path crawl <url> [--out <dir>] [--max <n>] [--urls <file>] [--add <file>] [--jobs <n>] [--version-url <url>] [page options]\n'
  + '       reader-path acr <model.json>... [--base <yaml> [--evidence <file>]] [--decisions <file>] --out <file.yaml>';

const usage = (text) => Object.assign(new Error(text), { usage: true });

function loadModel(f) {
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { throw new Error(`cannot read ${f}`); }
  let m;
  try { m = JSON.parse(text); } catch { m = null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error(`not a model file: ${f}`);
  if (!m.checks) throw new Error(`model has no checks; run reader-path again: ${f}`);
  return m;
}

function loadBase(f, yaml) {
  // The core schema has no timestamps: a date stays the text it was.
  const base = yaml.load(readFileSync(f, 'utf8'), { schema: yaml.CORE_SCHEMA }) ?? {};
  if (typeof base !== 'object' || Array.isArray(base)) throw new Error(`base is not a YAML mapping: ${f}`);
  const mapping = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (base.chapters != null && !mapping(base.chapters)) throw new Error(`chapters is not a mapping: ${f}`);
  for (const [id, chapter] of Object.entries(base.chapters ?? {})) {
    if (!mapping(chapter)) throw new Error(`chapter is not a mapping: ${id} in ${f}`);
    const rows = chapter.criteria;
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw new Error(`criteria is not a list: ${id} in ${f}`);
    const seen = new Set();
    for (const r of rows) {
      if (!mapping(r)) throw new Error(`criteria row is not a mapping: ${id} in ${f}`);
      const num = String(r.num);
      if (seen.has(num)) throw new Error(`base has two rows for ${num} in ${id}`);
      seen.add(num);
    }
  }
  return base;
}

async function writeAcr(files, { base, out, decisions, evidence }) {
  // Loaded here, so a run that hands over to Bun does not load them.
  const { default: yaml } = await import('js-yaml');
  const { buildReport, dump, loadCatalog, personRows } = await import('./src/acr.js');
  const { readDecisions } = await import('./src/proposals.js');
  let decided = [];
  if (decisions) {
    let text;
    try { text = readFileSync(decisions, 'utf8'); } catch { throw new Error(`cannot read ${decisions}`); }
    try { decided = readDecisions(text); } catch (e) { throw new Error(`${e.message}: ${decisions}`); }
  }
  const { checkEvidence, readEvidence } = await import('./src/evidence.js');
  let stored = {};
  if (evidence) {
    if (!base) throw new Error('--evidence needs --base: it is about the answers in that file');
    let text;
    try { text = readFileSync(evidence, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`cannot read ${evidence}`); }
    if (text !== undefined) try { stored = readEvidence(text); } catch (e) { throw new Error(`${e.message}: ${evidence}`); }
  }
  // A file given twice, in any spelling, is one page.
  const seen = new Set();
  files = files.filter((f) => !seen.has(resolve(f)) && seen.add(resolve(f)));
  const models = files.map(loadModel);
  const { runChecks } = await import('./src/run-checks.js');
  // A run is one user's pages (<run>/pages/<page>/model.json), and users
  // with different roles see different navigation: compare within a run.
  const runs = new Map();
  files.forEach((f, i) => {
    const key = dirname(dirname(resolve(f)));
    (runs.get(key) || runs.set(key, []).get(key)).push(models[i]);
  });
  for (const run of runs.values()) runChecks(run);
  const own = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  const axe = createRequire(import.meta.url)('axe-core/package.json');
  const d = new Date();
  const date = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-');
  const loaded = base ? loadBase(base, yaml) : null;
  const { report, conflicts, pending, automated, stale } = buildReport(models, loaded, loadCatalog(), { version: own.version, axe: axe.version, date, decisions: decided });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, dump(report));
  console.log(`wrote ${out}`);
  // With the evidence kept, a row that only a person can decide is no news.
  conflicts.filter((x) => !evidence || !x.endsWith('new evidence: not-evaluated')).forEach((x) => console.log(x));
  if (evidence) {
    const { rows, changed } = checkEvidence(models, personRows(loaded), stored);
    mkdirSync(dirname(evidence), { recursive: true });
    writeFileSync(evidence, JSON.stringify({ version: 1, rows }, null, 1) + '\n');
    changed.forEach((x) => console.log(x));
    console.log(`${changed.length} of ${Object.keys(rows).length} answers rest on evidence that changed`);
  }
  stale.forEach((d) => console.log(`stale decision (no proposal has its key): ${d.page ?? 'every page'}: ${d.key}`));
  const said = (m, start) => m.notes?.some?.((x) => String(x).startsWith(start));
  models.forEach((m, i) => {
    if (said(m, 'axe-core did not run')) console.log(`${files[i]}: axe-core did not run on this page; its rows need a person`);
    if (said(m, 'axe not added to frame')) console.log(`${files[i]}: axe-core did not check a frame on this page; its rows need a person`);
  });
  if (!Object.keys(loaded ?? {}).length) console.log('fill title, product.name and author.email before the report is used');
  const rows = (n) => (n === 1 ? 'row' : 'rows');
  console.log(`${pending} A and AA ${rows(pending)} still not-evaluated (a report cannot be published with them)`);
  console.log(`${automated} ${rows(automated)} proposed supports from automated rules only; a person confirms them`);
}

function pageOptions(values) {
  const settle = values.settle === undefined ? undefined : Number(values.settle);
  if (settle !== undefined && !(Number.isInteger(settle) && settle >= 0)) {
    throw new Error('--settle takes a whole number of milliseconds');
  }
  const idle = values.idle === undefined ? undefined : Number(values.idle);
  if (idle !== undefined && !(Number.isInteger(idle) && idle >= 0)) {
    throw new Error('--idle takes a whole number of milliseconds');
  }
  const allowPost = values['allow-post'];
  if (allowPost && !values.act) throw new Error('--allow-post needs --act: without it no write is blocked');
  if (allowPost?.some((p) => !p.startsWith('/'))) throw new Error('--allow-post takes a path that starts with /');
  return {
    allowPost,
    notPage: values['not-page'],
    storageState: values['storage-state'],
    ignoreHTTPSErrors: values['ignore-https-errors'],
    waitFor: values['wait-for'],
    idle,
    settle,
    ...(values.act ? { act: true } : {}),
    ...(values['no-views'] ? { views: false } : {}),
    // One line on stderr as each part ends, with the UTC time: a long run
    // can be followed while it goes.
    ...(values.trace ? { trace: (l) => process.stderr.write(`${new Date().toISOString().slice(11, 19)}Z ${l}\n`) } : {}),
  };
}

async function writeRun(start, values) {
  const { crawl } = await import('./src/crawl.js');
  const { pageUrl } = await import('./src/generate.js');
  const max = values.max === undefined ? undefined : Number(values.max);
  if (max !== undefined && !(Number.isInteger(max) && max > 0)) throw new Error('--max takes a whole number of pages');
  const jobs = values.jobs === undefined ? undefined : Number(values.jobs);
  if (jobs !== undefined && !(Number.isInteger(jobs) && jobs > 0)) throw new Error('--jobs takes a whole number of pages at a time');
  const list = (f) => (f === undefined ? undefined
    : readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(pageUrl));
  const urls = list(values.urls);
  const add = list(values.add);
  const { out, run } = await crawl(start === undefined ? undefined : pageUrl(start), { ...pageOptions(values), out: values.out, max, urls, add, jobs, versionUrl: values['version-url'] });
  console.log(`wrote ${join(out, 'run.json')}: ${run.pages.length} page(s), ${run.dropped.length} dropped, ${run.skipped.length} skipped`);
  for (const s of run.skipped) console.log(`skipped ${s.url}: ${s.why}`);
  if (run.build && JSON.stringify(run.build.before) !== JSON.stringify(run.build.after)) {
    console.log('the build changed during the run: see build in run.json before the numbers are used');
  }
  if (run.wrong.length) {
    // Loud, and an error: the numbers of such a run are not those of the site.
    console.error(`${run.wrong.length} page(s) are not the page asked for; they are left out of the run:`);
    for (const w of run.wrong) console.error(`  ${w.url}: ${w.why}`);
    if (run.notRead.length) console.error(`The run stopped after several in a row; ${run.notRead.length} page(s) were not read (notRead in run.json)`);
    process.exitCode = 1;
  }
  if (run.loading.length) console.log(`${run.loading.length} page(s) show a loading sign: look at them before the numbers are used`);
  if (run.discoverStillLoading.length) console.log(`${run.discoverStillLoading.length} page(s) were still loading when links were read: discovery may have missed links on them`);
}

async function writePage(url, values) {
  const { generate, pageUrl } = await import('./src/generate.js');
  const { render } = await import('./src/render.js');
  const out = values.out ?? 'reader-path-out';
  const model = await generate(pageUrl(url), pageOptions(values));
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'model.json'), JSON.stringify(model, null, 2) + '\n');
  writeFileSync(join(out, 'index.html'), render(model));
  console.log(`wrote ${join(out, 'index.html')} and ${join(out, 'model.json')}`);
}

// The options each command takes; --out is for all three.
const PAGE_OPTIONS = ['out', 'storage-state', 'ignore-https-errors', 'wait-for', 'idle', 'settle', 'no-views', 'act', 'allow-post', 'not-page', 'trace'];
const TAKES = {
  'the page command': PAGE_OPTIONS,
  crawl: [...PAGE_OPTIONS, 'max', 'urls', 'add', 'jobs', 'version-url'],
  acr: ['out', 'base', 'decisions', 'evidence'],
};
function onlyOptions(values, command) {
  for (const name of Object.keys(values)) {
    if (!TAKES[command].includes(name)) throw usage(`--${name} does not apply to ${command}\n${USAGE}`);
  }
}

try {
  const { values, positionals } = parseArgs({
    args: passed === undefined ? argv : JSON.parse(passed),
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      base: { type: 'string' },
      decisions: { type: 'string' },
      evidence: { type: 'string' },
      'storage-state': { type: 'string' },
      'ignore-https-errors': { type: 'boolean' },
      'wait-for': { type: 'string' },
      idle: { type: 'string' },
      settle: { type: 'string' },
      'no-views': { type: 'boolean' },
      act: { type: 'boolean' },
      'allow-post': { type: 'string', multiple: true },
      'not-page': { type: 'string', multiple: true },
      trace: { type: 'boolean' },
      max: { type: 'string' },
      urls: { type: 'string' },
      add: { type: 'string' },
      'version-url': { type: 'string' },
      jobs: { type: 'string' },
    },
  });
  if (positionals[0] === 'crawl') {
    if (positionals.length > 2 || (positionals.length === 1 && !values.urls)) throw usage(USAGE);
    onlyOptions(values, 'crawl');
    await writeRun(positionals[1], values);
  } else if (positionals[0] === 'acr') {
    if (positionals.length < 2 || !values.out) throw usage(USAGE);
    onlyOptions(values, 'acr');
    await writeAcr(positionals.slice(1), values);
  } else {
    if (positionals.length !== 1) throw usage(USAGE);
    onlyOptions(values, 'the page command');
    await writePage(positionals[0], values);
  }
} catch (e) {
  console.error(`reader-path: ${e.usage ? e.message : String(e.message).split(/\r?\n/)[0]}`);
  process.exit(1);
}

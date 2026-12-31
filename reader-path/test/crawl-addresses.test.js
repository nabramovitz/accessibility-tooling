import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from '../src/generate.js';
import { crawl, shape } from '../src/crawl.js';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));
const out = () => join(mkdtempSync(join(tmpdir(), 'reader-path-')), 'run');
const quick = { views: false, idle: 100 };

// A console: /list shows another view for each `view`, /gone says that the
// page is not there, /expired shows an error in place of its content,
// /private sends to the sign-in page, /strip drops its query.
async function site() {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const u = new URL(req.url, 'http://x');
    const html = (body, status = 200) => { res.writeHead(status, { 'content-type': 'text/html' }); res.end(`<!doctype html><html lang="en"><title>T ${u.pathname}</title><main>${body}</main></html>`); };
    if (req.method === 'POST') { req.resume(); return void res.end('ok'); }
    if (u.pathname === '/private') { res.writeHead(302, { location: '/login?back=secret' }); return void res.end(); }
    if (u.pathname === '/add-token') { res.writeHead(302, { location: `/list?view=${u.searchParams.get('view')}&token=secret` }); return void res.end(); }
    if (u.pathname === '/gone') return html('<h1>Page not found</h1>');
    if (u.pathname === '/broken') return void req.socket.destroy();
    if (u.pathname === '/missing') return html('<h1>Oops</h1>', 404);
    if (u.pathname === '/expired') return html('<h1>Organizations</h1><p>Authentication expired. Reconnect to refresh.</p>');
    if (u.pathname === '/about-errors') return html('<h1>Error</h1><h2>404 pages</h2><p>When you see "page not found", go back.</p>');
    if (u.pathname === '/strip') return html('<h1>Strip</h1><script>history.replaceState({}, "", "/strip")</script>');
    if (u.pathname === '/post') return html('<h1>Post</h1><script>for (const p of ["/api/a1/find", "/api/a1/export", "/api/a/b/find"]) fetch(p, { method: "POST", body: "x" }).catch(() => {})</script>');
    return html(`<h1>${u.pathname} ${u.searchParams.get('view') ?? 'default'}</h1>`);
  });
  await new Promise((r) => srv.listen(0, r));
  return { url: `http://localhost:${srv.address().port}`, seen, close: () => { srv.closeAllConnections?.(); srv.close(); } };
}
const withSite = (fn) => async () => { const s = await site(); try { await fn(s); } finally { s.close(); } };

test('--allow-post lets a named address through the write guard, and no other', withSite(async (s) => {
  const m = await generate(`${s.url}/post`, { ...quick, act: true, actKeys: '', actWatch: 0, actAfter: 100, allowPost: ['/api/*/find'] });
  assert.ok(s.seen.includes('POST /api/a1/find'), s.seen.join('; '));
  // * is one part of the path, so /api/a/b/find is another address.
  assert.deepEqual(s.seen.filter((x) => x.startsWith('POST') && x !== 'POST /api/a1/find'), []);
  assert.ok(m.notes.includes('write blocked: POST /api/a1/export'), m.notes.join('; '));
  assert.ok(m.notes.includes('write blocked: POST /api/a/b/find'));
}));

test('--allow-post needs --act, and a path', async () => {
  await assert.rejects(run('node', [CLI, 'http://localhost:9/', '--allow-post', '/api/find']), /--allow-post needs --act/);
  await assert.rejects(run('node', [CLI, 'http://localhost:9/', '--act', '--allow-post', 'api/find']), /--allow-post takes a path that starts with \//);
});

test('shape keeps a query, with ids collapsed and safe as a folder name', () => {
  assert.equal(shape('/list', '/', '?view=package'), 'list_view=package');
  assert.equal(shape('/list', '/', '?users=97f53674-bfea-4560-aca0-396f72b65552&b=..%2Fx y'), 'list_users=id_b=..-x-y');
  assert.equal(shape('/', '/', '?view=cve'), 'root_view=cve');
  assert.equal(shape('/list', '/', ''), 'list');
});

test('--urls: an address with a query is its own page, beside the one without', withSite(async (s) => {
  const dir = out();
  const { run: r } = await crawl(undefined, { ...quick, out: dir, urls: [`${s.url}/list`, `${s.url}/list?view=cve`, `${s.url}/list?view=package`] });
  assert.deepEqual(r.pages.map((p) => p.shape), ['list', 'list_view=cve', 'list_view=package']);
  assert.deepEqual(r.dropped, []);
  const m = JSON.parse(readFileSync(join(dir, 'pages', 'list_view=package', 'model.json'), 'utf8'));
  assert.ok(JSON.stringify(m.root).includes('/list package'));
  assert.equal(m.finalUrl, `${s.url}/list?view=package`);
}));

test('--urls: only the query that was asked for is kept', withSite(async (s) => {
  const { run: r } = await crawl(undefined, { ...quick, out: out(), urls: [`${s.url}/add-token?view=cve`] });
  assert.equal(r.pages[0].finalUrl, `${s.url}/list?view=cve`);
  assert.ok(!JSON.stringify(r).includes('secret'));
}));

test('--urls: a page that takes its query out of the address is read all the same', withSite(async (s) => {
  const { run: r } = await crawl(undefined, { ...quick, out: out(), urls: [`${s.url}/strip`, `${s.url}/strip?view=cve`] });
  assert.deepEqual(r.pages.map((p) => p.shape), ['strip', 'strip_view=cve']);
}));

test('--urls: two addresses of one shape get a folder each', withSite(async (s) => {
  const dir = out();
  const { run: r } = await crawl(`${s.url}/`, { ...quick, out: dir, urls: [`${s.url}/item/1`, `${s.url}/item/2`] });
  assert.deepEqual(r.pages.map((p) => p.shape), ['item_id', 'item_id_2']);
  assert.ok(existsSync(join(dir, 'pages', 'item_id_2', 'model.json')));
}));

test('a page that is not the page asked for is left out and named', withSite(async (s) => {
  const dir = out();
  const { run: r } = await crawl(undefined, { ...quick, out: dir, notPage: ['Reconnect to refresh'],
    urls: ['/list', '/gone', '/missing', '/about-errors', '/expired', '/private'].map((p) => s.url + p) });
  assert.deepEqual(r.pages.map((p) => p.shape), ['list', 'about-errors']);
  assert.deepEqual(r.wrong, [
    { url: `${s.url}/gone`, why: 'it says "Page not found"' },
    { url: `${s.url}/missing`, why: 'the server answered 404' },
    { url: `${s.url}/expired`, why: 'it shows "Reconnect to refresh"' },
    { url: `${s.url}/private`, why: 'a sign-in page came in its place' },
  ]);
  assert.ok(!existsSync(join(dir, 'pages', 'gone')));
}));

test('a page that does not load is left out and named; the run goes on', withSite(async (s) => {
  const { run: r } = await crawl(undefined, { ...quick, out: out(), urls: [`${s.url}/broken`, `${s.url}/list`] });
  assert.deepEqual(r.pages.map((p) => p.shape), ['list']);
  assert.equal(r.wrong.length, 1);
  assert.match(r.wrong[0].why, /^it could not be read: /);
  assert.ok(!r.wrong[0].why.includes('\n'));
  await assert.rejects(generate(`${s.url}/broken`, quick), 'the page command has no other page to go on with');
}));

test('three wrong pages in a row stop the run', withSite(async (s) => {
  const urls = ['/list', '/expired?a=1', '/expired?a=2', '/expired?a=3', '/expired?a=4', '/list?view=cve'].map((p) => s.url + p);
  const { run: r } = await crawl(undefined, { ...quick, out: out(), notPage: ['Reconnect to refresh'], urls });
  assert.equal(r.wrong.length, 3);
  assert.deepEqual(r.notRead, urls.slice(4));
  assert.deepEqual(r.pages.map((p) => p.shape), ['list']);
}));

test('the crawl command says which pages are wrong and ends with an error', withSite(async (s) => {
  const list = join(mkdtempSync(join(tmpdir(), 'reader-path-')), 'urls.txt');
  await run('node', ['-e', `require('fs').writeFileSync(${JSON.stringify(list)}, ${JSON.stringify(`${s.url}/list\n${s.url}/expired\n`)})`]);
  await assert.rejects(run('node', [CLI, 'crawl', '--urls', list, '--no-views', '--not-page', 'Reconnect to refresh', '--out', out()]), (e) => {
    assert.equal(e.code, 1);
    assert.match(e.stderr, /1 page\(s\) are not the page asked for/);
    assert.match(e.stderr, /expired: it shows "Reconnect to refresh"/);
    return true;
  });
}));

test('the page command notes a wrong page', withSite(async (s) => {
  const m = await generate(`${s.url}/gone`, quick);
  assert.ok(m.notes.includes('Not the page asked for: it says "Page not found"'), m.notes.join('; '));
}));

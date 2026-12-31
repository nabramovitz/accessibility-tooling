import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { generate } from '../src/generate.js';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));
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

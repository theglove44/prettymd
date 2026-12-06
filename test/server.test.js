import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.js';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
let server;
let base;

before(async () => {
  server = await startServer({ port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const get = (route, init) => fetch(`${base}${route}`, init);

test('serves the reader page with a strict content security policy', async () => {
  const res = await get('/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(await res.text(), /<title>PrettyMD<\/title>/);
});

test('reads a markdown file by absolute path', async () => {
  const res = await get(`/api/file?path=${encodeURIComponent(path.join(FIXTURES, 'sample.md'))}`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.kind, 'file');
  assert.equal(body.name, 'sample.md');
  assert.match(body.content, /# Migrating the billing service/);
});

test('reports folders so the UI can browse them', async () => {
  const res = await get(`/api/file?path=${encodeURIComponent(FIXTURES)}`);
  assert.deepEqual(await res.json(), { kind: 'dir', path: FIXTURES });
});

test('lists only markdown files and folders', async () => {
  const body = await (await get(`/api/list?path=${encodeURIComponent(FIXTURES)}`)).json();
  assert.deepEqual(body.files.map((f) => f.name), ['other.md', 'sample.md']);
});

test('refuses to read non-markdown files', async () => {
  const res = await get(`/api/file?path=${encodeURIComponent(fileURLToPath(import.meta.url))}`);
  assert.equal(res.status, 415);
});

test('gives a clear error for missing files', async () => {
  const res = await get('/api/file?path=/definitely/not/here.md');
  assert.equal(res.status, 404);
  assert.match((await res.json()).error, /Can't find/);
});

test('asset route only serves images', async () => {
  const res = await get(`/api/asset?path=${encodeURIComponent(path.join(FIXTURES, 'sample.md'))}`);
  assert.equal(res.status, 415);
});

test('static and vendor routes cannot escape their folders', async () => {
  for (const route of ['/..%2fpackage.json', '/vendor/marked/..%2f..%2fpackage.json', '/vendor/nope/x.js']) {
    assert.equal((await get(route)).status, 404, route);
  }
});

test('rejects requests for unexpected host names (DNS rebinding)', async () => {
  const res = await new Promise((resolve, reject) => {
    import('node:http').then(({ request }) => {
      const req = request(`${base}/api/ping`, { headers: { Host: 'evil.example' } }, resolve);
      req.on('error', reject);
      req.end();
    });
  });
  assert.equal(res.statusCode, 403);
});

test('shutdown requires the custom header', async () => {
  const res = await get('/api/shutdown', { method: 'POST' });
  assert.equal(res.status, 403);
});

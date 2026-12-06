// PrettyMD local server.
// Serves the reader UI and gives it read-only access to Markdown files (and
// the images they reference) on this computer. It listens on 127.0.0.1 by
// default, so nothing outside this machine can reach it.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const MODULES = path.join(APP_DIR, 'node_modules');
const VERSION = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version;

export const DEFAULT_PORT = 4747;
export const DEFAULT_HOST = '127.0.0.1';

export const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdx', '.txt']);
const IMAGE_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};
const MAX_FILE_BYTES = 25 * 1024 * 1024;

// Third-party browser libraries, served straight from node_modules so the app
// works offline. Only these folders are reachable under /vendor/.
const VENDOR_ROOTS = {
  marked: path.join(MODULES, 'marked/lib'),
  dompurify: path.join(MODULES, 'dompurify/dist'),
  hljs: path.join(MODULES, '@highlightjs/cdn-assets/es'),
  mermaid: path.join(MODULES, 'mermaid/dist'),
  literata: path.join(MODULES, '@fontsource-variable/literata'),
  inter: path.join(MODULES, '@fontsource-variable/inter'),
  jetbrains: path.join(MODULES, '@fontsource-variable/jetbrains-mono'),
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // Mermaid writes inline styles into its diagrams
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ');

/** Turn "~/notes/a.md" or a relative path into an absolute one. */
export function expandPath(input) {
  let p = String(input ?? '').trim();
  if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) p = p.slice(1, -1);
  if (p.startsWith('file://')) p = fileURLToPath(p);
  if (p === '~' || p.startsWith('~/')) p = path.join(os.homedir(), p.slice(1));
  return path.resolve(p);
}

export function isMarkdownPath(p) {
  return MARKDOWN_EXTENSIONS.has(path.extname(p).toLowerCase());
}

/** Resolve `rel` inside `root`, refusing anything that escapes it. */
function safeJoin(root, rel) {
  const full = path.resolve(root, '.' + path.sep + rel);
  return full === root || full.startsWith(root + path.sep) ? full : null;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function sendFile(res, file, type, extraHeaders = {}) {
  let stat;
  try { stat = await fsp.stat(file); } catch { throw new HttpError(404, 'Not found'); }
  if (!stat.isFile()) throw new HttpError(404, 'Not found');
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, ...extraHeaders });
  fs.createReadStream(file).pipe(res);
}

async function readMarkdown(rawPath) {
  if (!rawPath) throw new HttpError(400, 'No file path given.');
  const file = expandPath(rawPath);
  let stat;
  try { stat = await fsp.stat(file); } catch { throw new HttpError(404, `Can't find ${file}`); }
  if (stat.isDirectory()) return { kind: 'dir', path: file };
  if (!isMarkdownPath(file)) throw new HttpError(415, `${path.basename(file)} doesn't look like a Markdown file.`);
  if (stat.size > MAX_FILE_BYTES) throw new HttpError(413, 'That file is too large to open (over 25 MB).');
  const content = await fsp.readFile(file, 'utf8');
  return {
    kind: 'file', path: file, name: path.basename(file), dir: path.dirname(file),
    content, mtime: stat.mtimeMs, size: stat.size,
  };
}

async function listFolder(rawPath) {
  const dir = expandPath(rawPath || os.homedir());
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
  catch { throw new HttpError(404, `Can't open the folder ${dir}`); }
  const files = [];
  const folders = [];
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) folders.push({ name: e.name, path: full });
    else if (e.isFile() && isMarkdownPath(e.name) && path.extname(e.name).toLowerCase() !== '.txt') {
      const stat = await fsp.stat(full).catch(() => null);
      if (stat) files.push({ name: e.name, path: full, mtime: stat.mtimeMs, size: stat.size });
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  files.sort(byName);
  folders.sort(byName);
  const parent = path.dirname(dir);
  return { path: dir, name: path.basename(dir) || dir, parent: parent === dir ? null : parent, files, folders };
}

function watchFile(req, res, rawPath) {
  const file = expandPath(rawPath);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive',
  });
  res.write('retry: 2000\n\n');
  // Polling copes with editors that save by replacing the file, which breaks fs.watch.
  const onChange = (curr, prev) => {
    if (curr.mtimeMs !== prev.mtimeMs || curr.size !== prev.size) {
      res.write(`event: change\ndata: ${JSON.stringify({ mtime: curr.mtimeMs, exists: curr.nlink > 0 })}\n\n`);
    }
  };
  fs.watchFile(file, { interval: 600 }, onChange);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); fs.unwatchFile(file, onChange); });
}

function allowedHosts(host) {
  const names = new Set(['localhost', '127.0.0.1', '[::1]', os.hostname().toLowerCase()]);
  if (host && host !== '0.0.0.0' && host !== '::') names.add(host.toLowerCase());
  if (host === '0.0.0.0' || host === '::') {
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs ?? []) names.add(a.family === 'IPv6' ? `[${a.address}]` : a.address);
    }
  }
  for (const extra of (process.env.PRETTYMD_ALLOWED_HOSTS ?? '').split(',')) {
    if (extra.trim()) names.add(extra.trim().toLowerCase());
  }
  return names;
}

export function createServer({ host = DEFAULT_HOST } = {}) {
  const hosts = allowedHosts(host);

  return http.createServer(async (req, res) => {
    try {
      // Refuse requests addressed to unexpected host names (DNS-rebinding protection).
      const hostHeader = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
      if (!hosts.has(hostHeader)) throw new HttpError(403, 'Host not allowed');

      const url = new URL(req.url, 'http://localhost');
      const route = url.pathname;

      if (req.method === 'POST' && route === '/api/shutdown') {
        // The custom header can't be sent cross-site without CORS approval, which we never give.
        if (req.headers['x-prettymd'] !== '1') throw new HttpError(403, 'Forbidden');
        sendJson(res, 200, { ok: true });
        setTimeout(() => process.exit(0), 50);
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');

      if (route === '/api/ping') return sendJson(res, 200, { app: 'prettymd', version: VERSION, home: os.homedir() });
      if (route === '/api/file') return sendJson(res, 200, await readMarkdown(url.searchParams.get('path')));
      if (route === '/api/list') return sendJson(res, 200, await listFolder(url.searchParams.get('path')));
      if (route === '/api/watch') return watchFile(req, res, url.searchParams.get('path'));
      if (route === '/api/asset') {
        const file = expandPath(url.searchParams.get('path'));
        const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
        if (!type) throw new HttpError(415, 'Only images can be loaded.');
        // "sandbox" stops an SVG opened directly from running scripts on this origin.
        return await sendFile(res, file, type, { 'Content-Security-Policy': 'sandbox', 'Cache-Control': 'no-cache' });
      }

      if (route.startsWith('/vendor/')) {
        const [, , lib, ...rest] = route.split('/');
        const root = VENDOR_ROOTS[lib];
        const file = root && safeJoin(root, decodeURIComponent(rest.join('/')));
        if (!file) throw new HttpError(404, 'Not found');
        const type = STATIC_TYPES[path.extname(file)] ?? 'application/octet-stream';
        return await sendFile(res, file, type, { 'Cache-Control': 'public, max-age=86400' });
      }

      const rel = route === '/' ? 'index.html' : decodeURIComponent(route.slice(1));
      const file = safeJoin(PUBLIC_DIR, rel);
      if (!file) throw new HttpError(404, 'Not found');
      const type = STATIC_TYPES[path.extname(file)] ?? 'application/octet-stream';
      return await sendFile(res, file, type, {
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: err.message || 'Something went wrong' });
      else res.end();
    }
  });
}

export function startServer({ port = DEFAULT_PORT, host = DEFAULT_HOST } = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer({ host });
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

export function parseServerArgs(argv) {
  const opts = {
    port: Number(process.env.PRETTYMD_PORT) || DEFAULT_PORT,
    host: process.env.PRETTYMD_HOST || DEFAULT_HOST,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port') opts.port = Number(argv[++i]);
    else if (argv[i] === '--host') opts.host = argv[++i];
  }
  return opts;
}

// Run directly: `node server.js [--port 4747] [--host 127.0.0.1]`
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const opts = parseServerArgs(process.argv.slice(2));
  startServer(opts)
    .then(() => console.log(`PrettyMD is running at http://localhost:${opts.port}`))
    .catch((err) => {
      console.error(err.code === 'EADDRINUSE' ? `Port ${opts.port} is already in use.` : err.message);
      process.exit(1);
    });
}

#!/usr/bin/env node
// PrettyMD command line: open a Markdown file (or folder) in the reader.
//
//   prettymd notes.md          open a file
//   prettymd ~/Documents/ai    browse the Markdown files in a folder
//   prettymd                   open the start page
//   prettymd stop              stop the background server

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, DEFAULT_HOST, expandPath, isMarkdownPath, startServer } from '../server.js';

const SERVER_SCRIPT = fileURLToPath(new URL('../server.js', import.meta.url));

const HELP = `PrettyMD: a calm reader for Markdown files

Usage
  prettymd <file.md>       Open a Markdown file
  prettymd <folder>        Browse the Markdown files in a folder
  prettymd                 Open the start page
  prettymd stop            Stop the background server

Options
  --port <n>       Port to use (default ${DEFAULT_PORT}, or $PRETTYMD_PORT)
  --host <addr>    Address to listen on (default ${DEFAULT_HOST}, this computer only)
  --no-open        Print the link instead of opening a browser
  --foreground     Run the server in this terminal instead of the background
  -h, --help       Show this help
`;

function parseArgs(argv) {
  const opts = {
    port: Number(process.env.PRETTYMD_PORT) || DEFAULT_PORT,
    host: process.env.PRETTYMD_HOST || DEFAULT_HOST,
    open: true, foreground: false, target: null, command: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.command = 'help';
    else if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--host') opts.host = argv[++i];
    else if (a === '--no-open') opts.open = false;
    else if (a === '--foreground') opts.foreground = true;
    else if (a === 'stop' && !opts.target) opts.command = 'stop';
    else if (a.startsWith('-')) { console.error(`Unknown option ${a}\n`); opts.command = 'help'; }
    else opts.target = a;
  }
  return opts;
}

function baseUrl({ port, host }) {
  const name = host === DEFAULT_HOST || host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  return `http://${name}:${port}`;
}

async function ping(opts) {
  try {
    const res = await fetch(`${baseUrl(opts)}/api/ping`, { signal: AbortSignal.timeout(800) });
    const body = await res.json();
    return body.app === 'prettymd';
  } catch { return false; }
}

async function ensureServer(opts) {
  if (await ping(opts)) return;
  const child = spawn(process.execPath, [SERVER_SCRIPT, '--port', String(opts.port), '--host', opts.host], {
    detached: true, stdio: 'ignore',
  });
  child.unref();
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (await ping(opts)) return;
  }
  throw new Error(`Couldn't start the server on port ${opts.port}. Is something else using it? Try --port 4848.`);
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch { /* no browser available; the link is printed anyway */ }
}

function targetUrl(opts) {
  const base = baseUrl(opts);
  if (!opts.target) return `${base}/`;
  const full = expandPath(opts.target);
  if (!fs.existsSync(full)) throw new Error(`Can't find ${full}`);
  if (fs.statSync(full).isDirectory()) return `${base}/?dir=${encodeURIComponent(full)}`;
  if (!isMarkdownPath(full)) throw new Error(`${path.basename(full)} doesn't look like a Markdown file.`);
  return `${base}/?file=${encodeURIComponent(full)}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.command === 'help') return console.log(HELP);

  if (opts.command === 'stop') {
    if (!(await ping(opts))) return console.log('PrettyMD isn\'t running.');
    await fetch(`${baseUrl(opts)}/api/shutdown`, { method: 'POST', headers: { 'X-PrettyMD': '1' } });
    return console.log('PrettyMD stopped.');
  }

  const url = targetUrl(opts);

  if (opts.foreground) {
    if (await ping(opts)) throw new Error(`PrettyMD is already running on port ${opts.port}. Run "prettymd stop" first.`);
    await startServer(opts);
    console.log(`PrettyMD is running at ${baseUrl(opts)}  (Ctrl+C to stop)`);
  } else {
    await ensureServer(opts);
  }

  if (opts.open) openBrowser(url);
  console.log(opts.open ? `Opening ${url}` : url);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

#!/usr/bin/env node
/** Headless WebGL2 visual regression capture for ORRERY.
 *  Zero npm dependencies: launches local static server + headless Chrome over
 *  native Node WebSocket CDP and captures 8 deterministic planetary views.
 *
 *  Usage:
 *    node scripts/visual-capture.mjs [--out vr/data/visual-baselines] [--views earth-orbit,mars-orbit]
 */

import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VISUAL_VIEWS } from '../vr/sim/pitchShot.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

function parseArgs(argv) {
  let out = join(ROOT, 'vr', 'data', 'visual-baselines');
  let filter = null;
  let width = 1280;
  let height = 720;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) out = resolve(ROOT, argv[++i]);
    else if (argv[i] === '--views' && argv[i + 1]) filter = new Set(argv[++i].split(','));
    else if (argv[i] === '--width' && argv[i + 1]) width = Number(argv[++i]) || 1280;
    else if (argv[i] === '--height' && argv[i + 1]) height = Number(argv[++i]) || 720;
  }
  return { out, filter, width, height };
}

function startStaticServer() {
  return new Promise((resolveServer) => {
    const server = http.createServer((req, res) => {
      const cleanPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let filePath = resolve(ROOT, `.${cleanPath}`);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (existsSync(filePath) && cleanPath.endsWith('/')) filePath = join(filePath, 'index.html');
      if (!existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(readFileSync(filePath));
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolveServer({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function launchChrome(userDataDir, width, height) {
  return new Promise((resolveChrome, rejectChrome) => {
    if (!existsSync(CHROME)) {
      rejectChrome(new Error(`Chrome not found at ${CHROME}. Set CHROME_PATH.`));
      return;
    }
    const args = [
      '--headless=new',
      '--remote-debugging-port=0',
      '--use-gl=angle',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      `--window-size=${width},${height}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ];
    const proc = spawn(CHROME, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      rejectChrome(new Error(`Chrome timed out starting DevTools. stderr:\n${stderr}`));
    }, 20000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        const portMatch = m[1].match(/:(\d+)\//);
        resolveChrome({ proc, port: Number(portMatch[1]) });
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      rejectChrome(new Error(`Chrome exited early (${code}). stderr:\n${stderr}`));
    });
  });
}

async function connectPageTarget(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets = await res.json();
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('No page target from Chrome /json/list');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resOpen, rejOpen) => {
    ws.addEventListener('open', resOpen, { once: true });
    ws.addEventListener('error', rejOpen, { once: true });
  });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.method === 'Runtime.consoleAPICalled' && (msg.params?.type === 'error' || msg.params?.type === 'warning')) {
      const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      console.error(`  [console.${msg.params.type}]`, txt);
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params?.exceptionDetails;
      console.error('  [page-error]', d?.exception?.description || d?.text || JSON.stringify(d));
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject: fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(msg.error.message || JSON.stringify(msg.error)));
      else ok(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const id = ++seq;
    pending.set(id, { resolve: ok, reject: fail });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { ws, send };
}

async function waitForPitchReady(send, timeoutMs = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await send('Runtime.evaluate', {
      expression: 'Boolean(globalThis.__orreryPitchReady === true)',
      returnByValue: true,
    });
    if (r?.result?.value === true) return;
    await new Promise((rWait) => setTimeout(rWait, 150));
  }
  throw new Error('Timed out waiting for __orreryPitchReady');
}

const { out, filter, width, height } = parseArgs(process.argv.slice(2));
const views = filter ? VISUAL_VIEWS.filter((v) => filter.has(v.id)) : VISUAL_VIEWS;
mkdirSync(out, { recursive: true });
const userDataDir = mkdtempSync(join(tmpdir(), 'orrery-visual-'));

const { server, baseUrl } = await startStaticServer();
let chrome = null;
let ws = null;
const manifest = { capturedAt: new Date().toISOString(), width, height, views: [] };

try {
  chrome = await launchChrome(userDataDir, width, height);
  const conn = await connectPageTarget(chrome.port);
  ws = conn.ws;
  const { send } = conn;

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: false,
  });

  for (const view of views) {
    const url = `${baseUrl}/vr/?${view.query}&pitch=${view.pitch}`;
    const t0 = Date.now();
    process.stdout.write(`  [visual] ${view.id} … `);
    await send('Page.navigate', { url });
    await waitForPitchReady(send);
    await send('Runtime.evaluate', {
      expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))',
      awaitPromise: true,
    });
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const pngPath = join(out, `${view.id}.png`);
    writeFileSync(pngPath, Buffer.from(shot.data, 'base64'));
    const ms = Date.now() - t0;
    console.log(`ok (${ms}ms)`);
    manifest.views.push({ id: view.id, file: `${view.id}.png`, pitch: view.pitch, query: view.query, ms });
  }
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`visual-capture: wrote ${manifest.views.length} PNGs to ${out}`);
} finally {
  if (ws) try { ws.close(); } catch { /* ignore */ }
  if (chrome?.proc) {
    try { chrome.proc.kill('SIGKILL'); } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  server.closeAllConnections?.();
  server.close();
  try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(0);

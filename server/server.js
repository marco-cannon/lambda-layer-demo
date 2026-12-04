#!/usr/bin/env node
// Live demo server (no dependencies).
//  - serves the diagram page from docs/index.html
//  - proxies "Run live" invocations to the Lambda containers (avoids browser CORS)
//  - watches functions/ and layers/, rebuilds only the containers that use what changed,
//    refreshes merged-opt/, and pushes progress to the page (Server-Sent Events)
// Usage: node server/server.js [--open]      PORT=8080 by default
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8080);
const log = (...a) => console.log(`[${new Date().toLocaleTimeString()}]`, ...a);

// --- services, read from compose.yaml so there is one source of truth ---------
function loadServices() {
  let cfg;
  try {
    cfg = JSON.parse(execFileSync('docker', ['compose', 'config', '--format', 'json'], { cwd: ROOT, encoding: 'utf8' }));
  } catch (e) {
    console.error('Could not read compose.yaml through Docker. Is Docker Desktop running?');
    process.exit(1);
  }
  const out = {};
  for (const [name, s] of Object.entries(cfg.services)) {
    const a = (s.build && s.build.args) || {};
    out[name] = {
      fn: a.FUNCTION,
      layers: String(a.LAYERS || '').split(/\s+/).filter(Boolean),
      port: Number(s.ports && s.ports[0] && s.ports[0].published),
    };
  }
  return out;
}
const S = loadServices();

// Which services does a changed file affect?
function affected(rel) {
  const [top, name] = rel.split(path.sep);
  return Object.keys(S).filter((k) =>
    top === 'functions' ? S[k].fn === name : top === 'layers' ? S[k].layers.includes(name) : false);
}

// --- Server-Sent Events -----------------------------------------------------------
const clients = new Set();
let state = { building: false, services: [], files: [], reason: '' };
function send(o) {
  const msg = `data: ${JSON.stringify(o)}\n\n`;
  for (const c of clients) c.write(msg);
}
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000).unref();

// --- build queue ------------------------------------------------------------------
let pending = new Map(); // service -> Set(files)
let pendingReason = '';
let timer = null;
let building = false;

function queue(services, file, reason) {
  for (const s of services) {
    if (!pending.has(s)) pending.set(s, new Set());
    if (file) pending.get(s).add(file);
  }
  if (reason) pendingReason = reason;
  clearTimeout(timer);
  timer = setTimeout(flush, 400); // editors often write a file several times on save
}

async function flush() {
  if (building || !pending.size) return;
  const batch = pending; pending = new Map();
  const reason = pendingReason; pendingReason = '';
  const services = [...batch.keys()];
  const files = [...new Set([...batch.values()].flatMap((s) => [...s]))];
  building = true;
  try { await rebuild(services, files, reason); } finally { building = false; }
  if (pending.size) flush();
}

function run(args) {
  return new Promise((resolve) => {
    const p = spawn('docker', args, { cwd: ROOT });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
}

function waitReady(svc, ms = 8000) {
  const until = Date.now() + ms;
  return new Promise((resolve) => {
    const tryOnce = () => {
      const req = http.get({ host: '127.0.0.1', port: S[svc].port, path: '/' }, (r) => { r.resume(); resolve(true); });
      req.on('error', () => (Date.now() > until ? resolve(false) : setTimeout(tryOnce, 200)));
      req.setTimeout(1000, () => req.destroy());
    };
    tryOnce();
  });
}

async function refreshMerged(services) {
  fs.mkdirSync(path.join(ROOT, 'merged-opt'), { recursive: true });
  for (const svc of services.filter((s) => S[s].fn)) { // only Lambda functions
    const dest = path.join(ROOT, 'merged-opt', svc);
    fs.rmSync(dest, { recursive: true, force: true });
    await run(['compose', 'cp', `${svc}:/opt`, `merged-opt/${svc}`]);
    fs.mkdirSync(dest, { recursive: true }); // keep an (empty) folder for hello-no-layer
  }
}

async function rebuild(services, files, reason) {
  const t0 = Date.now();
  state = { building: true, services, files, reason };
  send({ type: 'building', services, files, reason });
  log(`${files.length ? 'changed: ' + files.join(', ') : reason} -> rebuilding ${services.join(', ')}`);
  const r = await run(['compose', 'up', '-d', '--build', '--no-deps', ...services]);
  if (r.code !== 0) {
    const tail = r.out.trim().split('\n').slice(-12).join('\n');
    log('build failed:\n' + tail);
    state = { building: false, services: [], files: [], reason: '' };
    send({ type: 'error', services, files, message: tail });
    return;
  }
  await Promise.all(services.map((s) => waitReady(s)));
  await refreshMerged(services);
  const ms = Date.now() - t0;
  log(`ready in ${(ms / 1000).toFixed(1)} s`);
  state = { building: false, services: [], files: [], reason: '' };
  send({ type: 'built', services, files, reason, ms });
}

// --- file watching ----------------------------------------------------------------
const IGNORE = /(^|[\\/])\.|~$|\.swp$|\.tmp$|node_modules/;
for (const dir of ['functions', 'layers']) {
  fs.watch(path.join(ROOT, dir), { recursive: true }, (_ev, f) => {
    if (!f || IGNORE.test(f)) return;
    const rel = path.join(dir, f.toString());
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) return;
    const svcs = affected(rel);
    if (svcs.length) queue(svcs, rel);
  });
}

// --- invoke proxy -----------------------------------------------------------------
function invoke(svc, body) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = http.request({
      host: '127.0.0.1', port: S[svc].port, method: 'POST',
      path: '/2015-03-31/functions/function/invocations',
      headers: { 'content-type': 'application/json' },
    }, (r) => {
      let d = '';
      r.on('data', (c) => { d += c; });
      r.on('end', () => resolve({ ok: true, status: r.statusCode, ms: Date.now() - t0, body: d }));
    });
    req.on('error', (e) => resolve({
      ok: false,
      error: e.code === 'ECONNREFUSED' ? `The ${svc} container is not running on :${S[svc].port}. Run ./demo.sh up.` : e.message,
    }));
    req.setTimeout(30000, () => req.destroy(new Error('Timed out after 30 s')));
    req.end(body);
  });
}

// --- HTTP -------------------------------------------------------------------------
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
const readBody = (req) => new Promise((resolve, reject) => {
  let d = '';
  req.on('data', (c) => { d += c; if (d.length > 65536) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => resolve(d));
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return fs.createReadStream(path.join(ROOT, 'docs', 'index.html')).pipe(res);
    }
    if (req.method === 'GET' && url.pathname === '/api/services') return json(res, 200, S);
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ type: 'hello', ...state })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    const m = url.pathname.match(/^\/api\/invoke\/([\w-]+)$/);
    if (req.method === 'POST' && m) {
      if (!S[m[1]]) return json(res, 404, { ok: false, error: `Unknown function ${m[1]}` });
      return json(res, 200, await invoke(m[1], (await readBody(req)) || '{}'));
    }
    if (req.method === 'POST' && url.pathname === '/api/rebuild') {
      queue(Object.keys(S), null, 'manual rebuild');
      return json(res, 202, { ok: true });
    }
    json(res, 404, { ok: false, error: 'Not found' });
  } catch (e) {
    json(res, 500, { ok: false, error: e.message });
  }
}).listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`;
  log(`Live demo on ${url}`);
  log(`Watching functions/ and layers/. Services: ${Object.entries(S).map(([k, v]) => `${k} :${v.port}`).join(', ')}`);
  if (process.argv.includes('--open') && process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  queue(Object.keys(S), null, 'startup'); // make sure every container is built and running
});

// A Lambda *extension*: a separate process that runs next to the function in the
// same execution environment. It registers with the Extensions API, then serves
// config values on localhost:2773 from an in-memory cache with a TTL.
// (Same idea, and port, as AWS's "Parameters and Secrets Lambda Extension".)
const http = require('node:http');

const NAME = 'config-cache';
const API = `http://${process.env.AWS_LAMBDA_RUNTIME_API}/2020-01-01/extension`;
const STORE = process.env.CONFIG_STORE_URL || 'http://config-store:4000';
const TTL_MS = Number(process.env.CONFIG_TTL_SECONDS || 30) * 1000;
const cache = new Map(); // name -> { value, fetchedAt }
const log = (...a) => console.log(`[${NAME}]`, ...a);

async function fromStore(name) {
  const r = await fetch(`${STORE}/parameters/${encodeURIComponent(name)}`);
  if (!r.ok) throw new Error(`store returned ${r.status} for ${name}`);
  return (await r.json()).value;
}

async function get(name) {
  const hit = cache.get(name);
  const age = hit ? Date.now() - hit.fetchedAt : null;
  if (hit && age < TTL_MS) return { name, value: hit.value, source: 'cache', ageSeconds: +(age / 1000).toFixed(1) };
  const value = await fromStore(name);
  cache.set(name, { value, fetchedAt: Date.now() });
  return { name, value, source: hit ? 'store (cache expired)' : 'store (first request)', ageSeconds: 0 };
}

// Local HTTP endpoint for the function
http.createServer(async (req, res) => {
  const m = req.url.match(/^\/config\/([\w.-]+)$/);
  if (!m) { res.writeHead(404); return res.end(); }
  try {
    const out = await get(m[1]);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}).listen(2773, '127.0.0.1');

// Extensions API lifecycle: register, then block on "next event" until SHUTDOWN
(async () => {
  const reg = await fetch(`${API}/register`, {
    method: 'POST',
    headers: { 'Lambda-Extension-Name': NAME, 'content-type': 'application/json' },
    body: JSON.stringify({ events: ['INVOKE', 'SHUTDOWN'] }),
  });
  const id = reg.headers.get('lambda-extension-identifier');
  log(`registered (ttl ${TTL_MS / 1000}s)`);
  for (;;) {
    const ev = await (await fetch(`${API}/event/next`, { headers: { 'Lambda-Extension-Identifier': id } })).json();
    if (ev.eventType === 'SHUTDOWN') { log('shutdown'); process.exit(0); }
  }
})().catch((e) => { log('fatal', e); process.exit(1); });

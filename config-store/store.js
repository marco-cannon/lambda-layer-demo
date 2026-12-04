// Stand-in for SSM Parameter Store / Secrets Manager: slow on purpose (300 ms),
// reads params.json on every request, and counts how often it is called.
const http = require('node:http');
const fs = require('node:fs');
let calls = 0;
http.createServer((req, res) => {
  const m = req.url.match(/^\/parameters\/([\w.-]+)$/);
  if (req.url === '/stats') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ calls })); }
  if (!m) { res.writeHead(200); return res.end('config-store'); }
  calls++;
  setTimeout(() => {
    const params = JSON.parse(fs.readFileSync(__dirname + '/params.json', 'utf8'));
    if (!(m[1] in params)) { res.writeHead(404); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ name: m[1], value: params[m[1]] }));
  }, 300);
}).listen(4000, () => console.log('config-store on :4000'));

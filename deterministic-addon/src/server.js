const http = require('http');
const { registry, manifest, parseStreamPath, collectStreams } = require('./runtime');

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET, OPTIONS', 'Access-Control-Allow-Headers':'Content-Type' }); return res.end(); }
  if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  if (url.pathname === '/manifest.json') return send(res, 200, manifest);
  if (url.pathname === '/sources') return send(res, 200, { sources: registry });
  if (url.pathname === '/health') return send(res, 200, { ok:true, version:manifest.version, sourcesEnabled:registry.filter(x=>x.status==='enabled').length, sourcesPlanned:registry.length });
  if (url.pathname.startsWith('/stream/')) {
    const request = parseStreamPath(url.pathname);
    if (!request) return send(res, 200, { streams: [] });
    try { return send(res, 200, { streams: await collectStreams(request) }); }
    catch (error) { console.error('stream lookup failed:', error && error.message ? error.message : String(error)); return send(res, 200, { streams: [] }); }
  }
  return send(res, 404, { error:'not found' });
});

const port = process.env.PORT || 7000;
server.listen(port, () => console.log('deterministic-addon listening on ' + port));

const http = require('http');
const sources = require('./sources');
const manifest = {
  id: 'hu.deterministic.addon', version: '0.1.0', name: 'Deterministic Addon',
  description: 'Deterministic detail-page selection prototype. No source modules enabled yet.',
  resources: ['stream'], types: ['movie','series'], idPrefixes: ['tt'],
  catalogs: [], behaviorHints: { configurable: false }
};
function send(res, body) {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(body));
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/manifest.json') return send(res, manifest);
  if (url.pathname.startsWith('/stream/')) return send(res, { streams: [] });
  if (url.pathname === '/sources') return send(res, { sources });
  if (url.pathname === '/health') return send(res, { ok: true, version: manifest.version, sourcesEnabled: sources.filter(s => s.status === 'enabled').length, sourcesPlanned: sources.length });
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});
const port = process.env.PORT || 7000;
server.listen(port, () => console.log(`deterministic-addon listening on ${port}`));

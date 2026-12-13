const { registry, manifest, parseStreamPath, collectStreams } = require('../../../deterministic-addon/src/runtime');

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

module.exports = async function deterministicAddonHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });

  const parts = Array.isArray(req.query.path) ? req.query.path : [req.query.path].filter(Boolean);
  const route = parts.join('/');
  if (route === 'manifest.json' || route === 'manifest') return send(res, 200, manifest);
  if (route === 'health') return send(res, 200, {
    ok: true, version: manifest.version,
    sourcesEnabled: registry.filter(item => item.status === 'enabled').length,
    sourcesPlanned: registry.length
  });
  if (route === 'sources') return send(res, 200, { sources: registry });
  if (route.startsWith('stream/')) {
    const request = parseStreamPath('/' + route);
    if (!request) return send(res, 200, { streams: [] });
    try { return send(res, 200, { streams: await collectStreams(request) }); }
    catch (error) {
      console.error('deterministic addon stream lookup failed:', error && error.message ? error.message : String(error));
      return send(res, 200, { streams: [] });
    }
  }
  return send(res, 404, { error: 'not found' });
};

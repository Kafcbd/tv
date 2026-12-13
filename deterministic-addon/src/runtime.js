const registry = require('./sources');

const manifest = {
  id: 'hu.deterministic.addon',
  version: '0.3.0',
  name: 'Deterministic Addon',
  description: 'Hungarian source adapter prototype with strict title/year/type selection.',
  resources: ['stream'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  catalogs: [],
  behaviorHints: { configurable: false }
};

function parseStreamPath(pathname) {
  const match = pathname.match(/^\/stream\/(movie|series)\/(tt\d+)(?::(\d+):(\d+))?\.json$/);
  if (!match) return null;
  const type = match[1];
  if (type === 'series' && (!match[3] || !match[4])) return null;
  if (type === 'movie' && (match[3] || match[4])) return null;
  return { type, imdbId: match[2], season: match[3] ? Number(match[3]) : undefined, episode: match[4] ? Number(match[4]) : undefined };
}

async function getMetadata(imdbId, type) {
  const response = await fetch('https://v3-cinemeta.strem.io/meta/' + type + '/' + encodeURIComponent(imdbId) + '.json', {
    headers: { accept: 'application/json' }, redirect: 'follow'
  });
  if (!response.ok) throw new Error('Metadata HTTP ' + response.status);
  const payload = await response.json(), meta = payload && payload.meta;
  if (!meta) throw new Error('Metadata not found');
  const titles = [meta.name, meta.title, meta.originalName, meta.original_name, ...(Array.isArray(meta.aliases) ? meta.aliases : [])]
    .filter(value => typeof value === 'string' && value.trim());
  const yearMatch = String(meta.year || meta.releaseInfo || '').match(/\b(18\d{2}|19\d{2}|20\d{2}|2100)\b/);
  if (!titles.length || !yearMatch) throw new Error('Metadata lacks exact title or year');
  return { type, titles: [...new Set(titles)], year: Number(yearMatch[1]) };
}

async function collectStreams(request) {
  const metadata = await getMetadata(request.imdbId, request.type);
  const normalizedRequest = { ...metadata, season: request.season, episode: request.episode, externalId: request.imdbId };
  const enabled = registry.filter(item => item.status === 'enabled' && item.adapter);
  const results = await Promise.allSettled(enabled.map(async item => {
    const adapterModule = require(item.adapter);
    if (typeof adapterModule.createAdapter !== 'function') throw new Error('Adapter factory missing: ' + item.id);
    return require('./pipeline').runSource(adapterModule.createAdapter(), normalizedRequest);
  }));
  const streams = [];
  results.forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    const sourceName = enabled[index].name;
    for (const stream of result.value.streams) streams.push({ name: sourceName, title: stream.title || sourceName, url: stream.url });
  });
  return streams;
}

module.exports = { registry, manifest, parseStreamPath, getMetadata, collectStreams };

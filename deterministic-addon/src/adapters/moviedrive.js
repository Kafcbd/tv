const API = 'https://moviedrive.hu/src/api/third.party/?req=';
const HEADERS = { 'user-agent': 'Nuvio Deterministic Addon/0.1', accept: '*/*' };

function parseYear(value) {
  const match = String(value || '').match(/\b(18\d{2}|19\d{2}|20\d{2}|2100)\b/);
  return match ? Number(match[1]) : null;
}

function parseVideoSources(body) {
  const urls = [...String(body || '').matchAll(/src:\s*'((?:\\.|[^'])*)'/g)];
  const sizes = [...String(body || '').matchAll(/size:\s*(\d+)/g)];
  return urls.map((match, index) => ({
    url: match[1].replace(/\\\//g, '/').replace(/\\'/g, "'"),
    title: sizes[index] ? sizes[index][1] + 'p' : 'Moviedrive',
    quality: sizes[index] ? Number(sizes[index][1]) : undefined
  })).filter(item => /^https?:\/\//i.test(item.url));
}

async function requestJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: HEADERS, redirect: 'follow' });
  if (!response.ok) throw new Error('Moviedrive HTTP ' + response.status);
  return response.json();
}

function createMoviedriveAdapter(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new TypeError('Fetch is unavailable');
  return {
    id: 'moviedrive',
    async search(request) {
      const queries = [...new Set((request.titles || []).filter(title => typeof title === 'string' && title.trim()))];
      const payloads = await Promise.all(queries.map(title =>
        requestJson(API + 'search&q=' + encodeURIComponent(title), fetchImpl)
      ));
      const byId = new Map();
      for (const payload of payloads) {
        for (const [key, entry] of Object.entries(payload || {})) {
          if (key === 'oldal_max' || !entry || typeof entry !== 'object' || entry.id == null) continue;
          const type = entry.type === 'Film' ? 'movie' : entry.type === 'Sorozat' ? 'series' : null;
          if (!type) continue;
          const candidate = {
            id: String(entry.id),
            detailId: String(entry.id),
            titles: [String(entry.title || '')],
            year: parseYear(entry.release),
            type,
            source: 'moviedrive'
          };
          byId.set(candidate.id, candidate);
        }
      }
      return [...byId.values()];
    },
    async episodes(show) {
      const payload = await requestJson(API + 'details&id=' + encodeURIComponent(show.detailId), fetchImpl);
      const eps = payload && payload.eps && typeof payload.eps === 'object' ? payload.eps : {};
      const results = [];
      for (const [seasonKey, episodeMap] of Object.entries(eps)) {
        const seasonMatch = String(seasonKey).match(/^(\d+)/);
        if (!seasonMatch || !episodeMap || typeof episodeMap !== 'object') continue;
        const season = Number(seasonMatch[1]);
        const ordered = Object.entries(episodeMap).sort((a, b) =>
          Number(String(a[0]).split('.')[0]) - Number(String(b[0]).split('.')[0]));
        ordered.forEach(([episodeKey, episodeCode]) => {
          const episodeMatch = String(episodeKey).match(/(\\d+)/);
          if (!episodeMatch) return;
          results.push({
            id: String(episodeCode),
            season,
            episode: Number(episodeMatch[1]),
            episodeKey,
            url: API + 'watch&type=Sorozat&id=' + encodeURIComponent(episodeCode)
          });
        });
      }
      return results;
    },
    async sources(detail, episode) {
      const url = detail.type === 'movie'
        ? API + 'watch&type=Film&id=' + encodeURIComponent(detail.detailId)
        : episode && episode.url;
      if (!url) return [];
      const response = await fetchImpl(url, { headers: HEADERS, redirect: 'follow' });
      if (!response.ok) throw new Error('Moviedrive source HTTP ' + response.status);
      return parseVideoSources(await response.text());
    }
  };
}

module.exports = { createAdapter: createMoviedriveAdapter, createMoviedriveAdapter, parseYear, parseVideoSources };

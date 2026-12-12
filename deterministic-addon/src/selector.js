const TAGS = new Set([
  'szinkronos', 'feliratos', 'magyar', 'hd', 'fullhd', 'bluray', 'webrip',
  '1080p', '720p', '2160p', '4k'
]);

function normalizeTitle(value, stripYear) {
  let s = String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, ' ').trim();
  const words = s ? s.split(/\s+/) : [];
  while (words.length && TAGS.has(words[words.length - 1])) words.pop();
  if (stripYear && words.length && words[words.length - 1] === String(stripYear)) words.pop();
  return words.join(' ');
}

function validRequest(request) {
  return !!request && ['movie', 'series'].includes(request.type) &&
    Number.isInteger(request.year) && request.year >= 1888 && request.year <= 2100 &&
    Array.isArray(request.titles) && request.titles.some(t => normalizeTitle(t, request.year)) &&
    (request.type !== 'series' || (Number.isInteger(request.season) && request.season > 0 &&
      Number.isInteger(request.episode) && request.episode > 0));
}

function selectCandidate(request, candidates, options = {}) {
  const requireEpisode = options.requireEpisode === true;
  if (!request || !['movie', 'series'].includes(request.type) ||
      !Number.isInteger(request.year) || request.year < 1888 || request.year > 2100 ||
      !Array.isArray(request.titles) || !request.titles.some(t => normalizeTitle(t, request.year)) ||
      (requireEpisode && request.type === 'series' &&
        (!Number.isInteger(request.season) || request.season < 1 ||
         !Number.isInteger(request.episode) || request.episode < 1))) {
    return { accepted: null, ambiguous: false, rejected: [], error: 'invalid-request' };
  }

  const titles = new Set(request.titles.map(t => normalizeTitle(t, request.year)).filter(Boolean));
  const accepted = [];
  const rejected = [];
  for (const c of Array.isArray(candidates) ? candidates : []) {
    const reasons = [];
    if (!c || typeof c !== 'object') {
      rejected.push({ id: null, reasons: ['invalid-candidate'] });
      continue;
    }
    if (typeof c.id !== 'string' || !c.id.trim()) reasons.push('missing-detail-id');
    if (!Array.isArray(c.titles) || !c.titles.some(t => titles.has(normalizeTitle(t, request.year)))) reasons.push('title');
    if (!Number.isInteger(c.year) || c.year !== request.year) reasons.push('year');
    if (c.type !== request.type) reasons.push('type');
    if (requireEpisode && request.type === 'series') {
      if (c.season !== request.season) reasons.push('season');
      if (c.episode !== request.episode) reasons.push('episode');
    }
    if (request.externalId && c.externalId && c.externalId !== request.externalId) reasons.push('externalId');
    if (reasons.length) rejected.push({ id: c.id || null, reasons });
    else accepted.push(c);
  }
  return { accepted: accepted.length === 1 ? accepted[0] : null, ambiguous: accepted.length > 1, rejected };
}

function selectEpisodeCandidate(request, show, episodes) {
  if (!show || show.type !== 'series') {
    return { accepted: null, ambiguous: false, rejected: [], error: 'invalid-show' };
  }
  const normalizedEpisodes = (Array.isArray(episodes) ? episodes : []).map(episode => ({
    ...episode,
    titles: show.titles,
    year: show.year,
    type: 'series'
  }));
  return selectCandidate({
    type: 'series',
    titles: show.titles,
    year: show.year,
    season: request.season,
    episode: request.episode
  }, normalizedEpisodes, { requireEpisode: true });
}

module.exports = { normalizeTitle, validRequest, selectCandidate, selectEpisodeCandidate };

const { selectCandidate } = require('./selector');

function emptyResult(sourceId, selection, episodeSelection) {
  return { sourceId, streams: [], selection, ...(episodeSelection ? { episodeSelection } : {}) };
}

// Source adapter contract: search(request), episodes(detail, request), sources(detail, episode).
// Adapters must only return candidates and links discovered from their own public pages/APIs.
async function runSource(module, request) {
  if (!module || typeof module.id !== 'string' || !module.id ||
      typeof module.search !== 'function' || typeof module.sources !== 'function') {
    throw new TypeError('Invalid source adapter');
  }

  const candidates = await module.search(request);
  const selection = selectCandidate(request, candidates);
  if (!selection.accepted) return emptyResult(module.id, selection);

  let episode = null;
  let episodeSelection = null;
  if (request.type === 'series') {
    if (typeof module.episodes !== 'function') {
      return emptyResult(module.id, selection, { accepted: null, ambiguous: false, rejected: [], error: 'episode-adapter-unavailable' });
    }
    const episodes = await module.episodes(selection.accepted, request);
    episodeSelection = selectCandidate(request, (Array.isArray(episodes) ? episodes : []).map(e => ({
      ...e,
      titles: selection.accepted.titles,
      year: selection.accepted.year,
      type: 'series'
    })));
    if (!episodeSelection.accepted) return emptyResult(module.id, selection, episodeSelection);
    episode = episodeSelection.accepted;
  }

  const links = await module.sources(selection.accepted, episode);
  if (!Array.isArray(links)) return emptyResult(module.id, selection, { error: 'invalid-source-response' });

  // Do not leak links that cannot be represented as playable Nuvio streams.
  const streams = links.filter(link => link && typeof link.url === 'string' && /^https?:\\/\\//i.test(link.url));
  return { sourceId: module.id, streams, selection, ...(episodeSelection ? { episodeSelection } : {}) };
}

module.exports = { runSource };

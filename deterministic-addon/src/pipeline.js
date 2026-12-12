const { selectCandidate, selectEpisodeCandidate } = require('./selector');

function emptyResult(sourceId, selection, episodeSelection) {
  return { sourceId, streams: [], selection, ...(episodeSelection ? { episodeSelection } : {}) };
}

// Adapter contract: search(request), episodes(show, request), sources(detail, episode).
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
    episodeSelection = selectEpisodeCandidate(request, selection.accepted, episodes);
    if (!episodeSelection.accepted) return emptyResult(module.id, selection, episodeSelection);
    episode = episodeSelection.accepted;
  }

  const links = await module.sources(selection.accepted, episode);
  if (!Array.isArray(links)) return emptyResult(module.id, selection, { error: 'invalid-source-response' });

  const streams = links.filter(link => link && typeof link.url === 'string' && /^https?:\/\//i.test(link.url));
  return { sourceId: module.id, streams, selection, ...(episodeSelection ? { episodeSelection } : {}) };
}

module.exports = { runSource };

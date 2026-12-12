const { selectCandidate } = require('./selector');
// Generic pipeline for lawful/public source modules supplied by the operator.
// A module provides: search(request), episodes(candidate, season), sources(candidate, episode)
async function runSource(module, request) {
  const candidates = await module.search(request);
  const selection = selectCandidate(request, candidates);
  if (!selection.accepted) return { sourceId: module.id, streams: [], selection };
  let episode = null;
  if (request.type === 'series') {
    const episodes = await module.episodes(selection.accepted, request.season);
    const epSelection = selectCandidate(request, episodes.map(e => ({ ...e, titles: selection.accepted.titles, year: selection.accepted.year, type: 'series' })));
    if (!epSelection.accepted) return { sourceId: module.id, streams: [], selection: epSelection };
    episode = epSelection.accepted;
  }
  const links = await module.sources(selection.accepted, episode);
  return { sourceId: module.id, streams: links, selection };
}
module.exports = { runSource };

'use strict';
/**
 * Create provenance only from explicit scraper evidence. A series page is verified
 * only when its title and both requested episode coordinates have been confirmed.
 */
function createSourcePageContext(options = {}) {
  const meta = options.meta || {};
  const isSeries = meta.type === 'series' || (meta.season != null && meta.episode != null);
  const pageLoaded = options.pageLoaded === true;
  const titleMatched = options.titleMatched === true;
  const seasonMatched = isSeries && options.seasonMatched === true && Number(options.season) === Number(meta.season);
  const episodeMatched = isSeries && options.episodeMatched === true && Number(options.episode) === Number(meta.episode);
  const yearMatched = !isSeries && options.yearMatched === true;
  const verified = pageLoaded && titleMatched && (!isSeries || (seasonMatched && episodeMatched));
  return {
    sourceId: String(options.sourceId || 'aggregator'),
    sourcePage: {
      url: String(options.url || ''), title: String(options.title || ''),
      ...(options.episodeTitle ? { episodeTitle: String(options.episodeTitle) } : {}),
      season: seasonMatched ? Number(meta.season) : null,
      episode: episodeMatched ? Number(meta.episode) : null,
      year: yearMatched && Number.isInteger(Number(meta.year)) ? Number(meta.year) : null,
      verified,
      verification: { pageLoaded, titleMatched, ...(isSeries ? { seasonMatched, episodeMatched } : { yearMatched }) }
    },
    requestedMeta: { ...meta },
    clientIp: meta.clientIp || null
  };
}
module.exports = { createSourcePageContext };

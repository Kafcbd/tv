'use strict';
const { extractEpisodeData, isTechnicalTitle } = require('./candidate.cjs');
function normalizeEmbedTitleForComparison(value) {
  return String(value || '')
    .replace(/\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:hu|com|net|org|io|tv|to|ru|me|cc|info|biz|xyz|site|online)\b/gi, ' ')
    .replace(/\b(?:filmvilág2|filmvilag2|dmdamedia|jobbmintatv|hdmozi|filminvázió|filminvazio|sorozat\.cc|sorozatok\.net|videakid|filmezek)\b/gi, ' ')
    .replace(/\b(?:2160p|1440p|1080p|720p|576p|540p|480p|360p|240p|4k|8k|uhd|fhd|hd|bluray|blu-ray|brrip|webrip|web-dl|hdtv|dvdrip|x264|x265|h\.?264|h\.?265|hevc|avc|10bit|8bit|aac\d*(?:\.\d+)?|dts|ddp\d*(?:\.\d+)?)\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*-\s*$/, ' ')
    .replace(/[()\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function verifySourcePage(page, requested) {
  if (!page || page.verified !== true) return { accepted: false, reason: 'source-page-unverified', warnings: [] };
  const proof = page.verification || {};
  if (proof.pageLoaded !== true || proof.titleMatched !== true) return { accepted: false, reason: 'source-page-proof-incomplete', warnings: [] };
  if (requested.type === 'series') {
    const season = page.season ?? proof.season, episode = page.episode ?? proof.episode;
    const seasonOk = Number.isInteger(season) ? season === requested.season : proof.seasonMatched === true;
    const episodeOk = Number.isInteger(episode) ? episode === requested.episode : proof.episodeMatched === true;
    if (!seasonOk || !episodeOk) return { accepted: false, reason: 'source-page-episode-unverified', warnings: [] };
  }
  if (requested.type === 'movie' && requested.year && page.year && page.year !== requested.year) return { accepted: false, reason: 'source-page-year-mismatch', warnings: [] };
  return { accepted: true, mode: 'aggregator', titleSource: 'sourcePage', warnings: [] };
}
function verifyEmbed(embed, requested, titleScore) {
  const title = embed && typeof embed.title === 'string' ? embed.title.trim() : '';
  if (!title || isTechnicalTitle(title)) return { accepted: titleScore >= 65, mode: 'direct', titleSource: 'legacy-or-request', warnings: [], reason: titleScore >= 65 ? null : 'title-not-matched' };
  const parsed = extractEpisodeData(title);
  if (requested.type === 'series') {
    if (parsed.season !== null && requested.season !== null && parsed.season !== requested.season) return { accepted: false, mode: 'direct', titleSource: 'embed', warnings: [], reason: 'season-mismatch' };
    if (parsed.episode !== null && requested.episode !== null && parsed.episode !== requested.episode) return { accepted: false, mode: 'direct', titleSource: 'embed', warnings: [], reason: 'episode-mismatch' };
  } else if (requested.year && parsed.year && parsed.year !== requested.year) return { accepted: false, mode: 'direct', titleSource: 'embed', warnings: [], reason: 'year-mismatch' };
  return { accepted: titleScore >= 65, mode: 'direct', titleSource: 'embed', warnings: [], reason: titleScore >= 65 ? null : 'title-not-matched' };
}
function verifyCandidate(candidate, titleScore, embedTitleScore = titleScore) {
  // Preserve the previous rankStreams(minScore) contract for untouched legacy scrapers.
  if (candidate.legacy) return { accepted: true, mode: 'legacy', titleSource: 'legacy', warnings: [] };
  if (candidate.sourcePage) {
    const pageResult = verifySourcePage(candidate.sourcePage, candidate.requested);
    if (!pageResult.accepted) return pageResult;
    const embedTitle = candidate.embed && candidate.embed.title;
    if (embedTitle && !isTechnicalTitle(embedTitle)) {
      const parsed = extractEpisodeData(embedTitle), page = candidate.sourcePage;
      const titleContradiction = Number.isFinite(embedTitleScore) && embedTitleScore < 65;
      const seasonContradiction = parsed.season !== null && page.season !== null && parsed.season !== page.season;
      const episodeContradiction = parsed.episode !== null && page.episode !== null && parsed.episode !== page.episode;
      if (titleContradiction || seasonContradiction || episodeContradiction) {
        const detail = seasonContradiction || episodeContradiction ? 'S' + String(parsed.season ?? '?').padStart(2, '0') + 'E' + String(parsed.episode ?? '?').padStart(2, '0') : embedTitle;
        return { ...pageResult, warnings: ['⚠️ Videócím eltér: ' + detail] };
      }
    }
    return pageResult;
  }
  return verifyEmbed(candidate.embed, candidate.requested, titleScore);
}
module.exports = { verifyCandidate, verifySourcePage, verifyEmbed, normalizeEmbedTitleForComparison };

'use strict';
const TECHNICAL_TITLE_RE = /^(?:video|movie|film|file|stream|player|output|index|blob|download)(?:[._ -].*)?\.(?:mp4|mkv|avi|mov|webm|m3u8)$/i;
const MEDIA_EXTENSION_RE = /\.(?:mp4|mkv|avi|mov|webm|m3u8)$/i;
function cleanText(value) { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; }
function isTechnicalTitle(value) {
  const title = cleanText(value);
  if (!title) return true;
  const first = title.split(/[\r\n]/, 1)[0].trim();
  return TECHNICAL_TITLE_RE.test(first) || (MEDIA_EXTENSION_RE.test(first) && !/[a-zá-ű]{3}/i.test(first.replace(MEDIA_EXTENSION_RE, '')));
}
function extractEpisodeData(value) {
  const title = cleanText(value);
  if (!title || isTechnicalTitle(title)) return { season: null, episode: null, year: null };
  const match = title.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i) || title.match(/\b(\d{1,2})\s*[xX]\s*(\d{1,3})\b/) || title.match(/\b(\d{1,2})\.?\s*évad\s*(\d{1,3})\.?\s*rész\b/i);
  const yearMatch = title.match(/\b(18\d{2}|19\d{2}|20\d{2}|21\d{2})\b/);
  return { season: match ? Number(match[1]) : null, episode: match ? Number(match[2]) : null, year: yearMatch ? Number(yearMatch[1]) : null };
}
function normalizeCandidate(meta, rawStream) {
  const stream = rawStream && typeof rawStream === 'object' ? rawStream : {};
  const explicitPage = stream.sourcePage || stream.page || null;
  const explicitEmbed = stream.embed && typeof stream.embed === 'object' ? stream.embed : (stream.embedTitle || stream.embedUrl ? { title: stream.embedTitle || '', url: stream.embedUrl || '' } : null);
  const legacyTitle = cleanText(stream.title || stream.name);
  const sourcePage = explicitPage && typeof explicitPage === 'object' ? {
    url: cleanText(explicitPage.url), title: cleanText(explicitPage.title), episodeTitle: cleanText(explicitPage.episodeTitle),
    season: Number.isInteger(explicitPage.season) ? explicitPage.season : null,
    episode: Number.isInteger(explicitPage.episode) ? explicitPage.episode : null,
    year: Number.isInteger(explicitPage.year) ? explicitPage.year : null,
    verified: explicitPage.verified === true,
    verification: explicitPage.verification && typeof explicitPage.verification === 'object' ? { ...explicitPage.verification } : {}
  } : null;
  const embed = explicitEmbed ? { ...explicitEmbed, title: cleanText(explicitEmbed.title) } : explicitPage ? { title: '', url: '' } : { title: legacyTitle.split(/[\r\n]/, 1)[0], url: '' };
  const requested = {
    type: meta && meta.type === 'series' ? 'series' : 'movie',
    season: Number.isInteger(meta && meta.season) ? meta.season : null,
    episode: Number.isInteger(meta && meta.episode) ? meta.episode : null,
    year: Number.isInteger(meta && meta.year) ? meta.year : null,
    hungarianTitle: cleanText(meta && meta.hungarianTitle), englishTitle: cleanText(meta && meta.englishTitle)
  };
  return { sourceId: cleanText(stream.source || stream.sourceId), sourcePage, embed, requested, stream: { ...stream }, legacy: !explicitPage && !explicitEmbed && !['videa', 'indavideo'].includes(cleanText(stream.source || stream.sourceId).toLowerCase()), cacheKey: cleanText(stream.cacheKey || stream.url) };
}
module.exports = { normalizeCandidate, extractEpisodeData, isTechnicalTitle };

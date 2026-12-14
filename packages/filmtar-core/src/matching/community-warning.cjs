'use strict';

function normalizeComparableTitle(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(?:s\d{1,2}\s*e\d{1,3}|\d{1,2}\s*x\s*\d{1,3})\b/gi, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shouldWarnCommunityUpload(stream = {}) {
  const details = stream.matchDetails || {};
  const warnings = [
    ...(Array.isArray(stream.warnings) ? stream.warnings : []),
    ...(Array.isArray(details.warnings) ? details.warnings : [])
  ];
  if (warnings.some(value => /c[ií]m.{0,30}elt[eé]r|elt[eé]r.{0,30}c[ií]m|mismatch|contradict/i.test(String(value)))) return true;
  if (stream.yearVerified === false) return true;

  // Trust the central matcher after it has verified source-page provenance.
  if (details.titleSource === 'sourcePage') return false;
  if (details.titleSource && details.titleSource !== 'sourcePage') return true;

  const page = stream.sourcePage || stream.page;
  if (!page || page.verified !== true) return true;

  const pageTitle = normalizeComparableTitle(page.title || page.episodeTitle);
  const embedTitle = normalizeComparableTitle(stream.embed?.title);
  if (!pageTitle || !embedTitle) return false;
  if (/^(?:video|player|watch|embed|stream|loading|unknown|byse|vidara)$/.test(embedTitle)) return false;

  return pageTitle !== embedTitle && !pageTitle.includes(embedTitle) && !embedTitle.includes(pageTitle);
}

module.exports = { shouldWarnCommunityUpload };

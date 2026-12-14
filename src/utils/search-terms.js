'use strict';
function stripDiacritics(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function normalizeSearchTitle(value) { return stripDiacritics(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function getSearchTitleVariants(meta = {}) {
  const titles = [meta.hungarianTitle, meta.englishTitle, ...(Array.isArray(meta.searchTitles) ? meta.searchTitles : [])];
  const out = [], seen = new Set();
  for (const raw of titles) {
    const title = String(raw || '').trim();
    if (!title) continue;
    const variants = [title, stripDiacritics(title), title.replace(/^(?:A|Az|The|An)\s+/i, ''), stripDiacritics(title).replace(/^(?:A|Az|The|An)\s+/i, '')];
    for (const variant of variants) { const value = variant.trim(), key = value.toLocaleLowerCase(); if (!key || seen.has(key)) continue; seen.add(key); out.push(value); }
  }
  return out;
}
module.exports = { stripDiacritics, normalizeSearchTitle, getSearchTitleVariants };

'use strict';
const { createSourcePageContext } = require('../matching/source-page');
const { resolveAnyEmbed } = require('../utils/hosters');
const { getSearchTitleVariants, normalizeSearchTitle } = require('../utils/search-terms');

const BASE_URL = 'https://filmi.hu';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
function decode(value) { return String(value || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))); }
function strip(value) { return decode(String(value || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); }
function norm(value) { return strip(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function titleMatches(title, meta) {
  const candidate = normalizeSearchTitle(title);
  if (!candidate) return false;
  const targets = new Set(getSearchTitleVariants(meta).map(normalizeSearchTitle));
  const withoutYear = candidate.replace(/\b(?:19|20)\d{2}\b/g, '').replace(/\s+/g, ' ').trim();
  return targets.has(candidate) || targets.has(withoutYear);
}
function extractCards(html) {
  const out = [], seen = new Set();
  const add = (href, text) => { try { const url = new URL(decode(href), BASE_URL); if (!/^\/video\//.test(url.pathname) || seen.has(url.href)) return; const title = strip(text); if (!title) return; seen.add(url.href); out.push({ url: url.href, title }); } catch {} };
  for (const card of String(html || '').matchAll(/<div\b[^>]*class=["'][^"']*\bcard\s+tip\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)) {
    const link = card[1].match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (link) add(link[1], link[2]);
  }
  if (!out.length) for (const link of String(html || '').matchAll(/<a\b[^>]*href=["']([^"']*\/video\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) add(link[1], link[2]);
  return out;
}
function extractEmbeds(html) {
  const out = [], seen = new Set();
  const patterns = [/<(?:iframe|source)\b[^>]*(?:src|data-src)=["']([^"']+)["'][^>]*>/gi, /\bdata-url=["']([^"']+)["']/gi];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(String(html || ''))) !== null) {
      try { const url = new URL(decode(match[1]), BASE_URL).href; if (!seen.has(url)) { seen.add(url); out.push(url); } } catch {}
    }
  }
  return out;
}
function extractEmbed(html) { return extractEmbeds(html)[0] || ''; }

async function scrapeFilmi(meta, deps = {}) {
  if (!meta || meta.type !== 'movie') return [];
  const fetchImpl = deps.fetch || global.fetch;
  const resolveEmbed = deps.resolveAnyEmbed || resolveAnyEmbed;
  const titles = getSearchTitleVariants(meta);
  const candidates = new Map();
  for (const title of titles) {
    try {
      const searchUrl = BASE_URL + '/?search=' + encodeURIComponent(title);
      const searchRes = await fetchImpl(searchUrl, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(10000) });
      if (!searchRes.ok) continue;
      for (const card of extractCards(await searchRes.text())) {
        if (titleMatches(card.title, meta) && !candidates.has(card.url)) candidates.set(card.url, card);
      }
    } catch (error) { if (deps.onError) deps.onError(error); }
  }
  for (const card of candidates.values()) {
    try {
      const pageRes = await fetchImpl(card.url, { headers: { 'User-Agent': UA, Referer: BASE_URL + '/' }, signal: AbortSignal.timeout(10000) });
      if (!pageRes.ok) continue;
      const pageHtml = await pageRes.text();
      const sourceTitle = card.title || meta.hungarianTitle || meta.englishTitle;
      const expectedYear = String(meta.year || '').match(/(?:19|20)\d{2}/)?.[0];
      const pageYear = pageHtml.match(/(?:datePublished|release_date|releaseYear|release_year)[^0-9]{0,50}((?:18|19|20)\d{2})/i) || pageHtml.match(/<time[^>]+datetime=["'][^"']*((?:18|19|20)\d{2})/i);
      const foundYear = sourceTitle.match(/(?:19|20)\d{2}/)?.[0] || pageYear?.[1] || '';
      if (expectedYear && foundYear && expectedYear !== foundYear) continue;
      const context = createSourcePageContext({ meta, sourceId: 'filmi', url: card.url, title: sourceTitle, pageLoaded: true, titleMatched: true, yearMatched: !expectedYear || !foundYear || expectedYear === foundYear });
      for (const embedUrl of extractEmbeds(pageHtml)) {
        const resolved = await resolveEmbed(embedUrl, { ...context, sourceId: 'filmi' });
        if (!Array.isArray(resolved) || !resolved.length) continue;
        return resolved.map(stream => ({ ...stream, source: 'filmi', sourcePage: { ...context.sourcePage }, embed: stream.embed || { provider: new URL(embedUrl).hostname, title: stream.videoTitle || '', url: embedUrl } }));
      }
    } catch (error) { if (deps.onError) deps.onError(error); }
  }
  return [];
}
module.exports = { scrapeFilmi, extractCards, extractEmbed, extractEmbeds, titleMatches };

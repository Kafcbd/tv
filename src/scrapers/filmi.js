'use strict';
const { createSourcePageContext } = require('../matching/source-page');
const { resolveAnyEmbed } = require('../utils/hosters');

const BASE_URL = 'https://filmi.hu';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
function decode(value) { return String(value || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))); }
function strip(value) { return decode(String(value || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); }
function norm(value) { return strip(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function titleMatches(title, meta) {
  const candidate = norm(title); if (!candidate) return false;
  const targets = [meta.hungarianTitle, meta.englishTitle, ...(meta.searchTitles || [])].filter(Boolean).map(norm);
  const yearToken = String(meta.year || '').match(/(?:19|20)\d{2}/)?.[0];
  if (!targets.some(t => candidate === t || (yearToken && candidate === t + ' ' + yearToken))) return false;
  const year = String(meta.year || '').match(/(?:19|20)\d{2}/)?.[0];
  const foundYear = String(title).match(/(?:19|20)\d{2}/)?.[0];
  return !year || !foundYear || year === foundYear;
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
function extractEmbed(html) {
  const patterns = [/<iframe\b[^>]*(?:src|data-src)=["']([^"']+)["']/i, /<source\b[^>]*src=["']([^"']+)["']/i];
  for (const re of patterns) { const m = String(html || '').match(re); if (m) { try { return new URL(decode(m[1]), BASE_URL).href; } catch {} } }
  return '';
}
async function scrapeFilmi(meta, deps = {}) {
  if (!meta || meta.type !== 'movie') return [];
  const fetchImpl = deps.fetch || global.fetch;
  const resolveEmbed = deps.resolveAnyEmbed || resolveAnyEmbed;
  const titles = [...new Set([meta.hungarianTitle, meta.englishTitle, ...(meta.searchTitles || [])].filter(Boolean))];
  for (const title of titles) {
    try {
      const searchUrl = `${BASE_URL}/?search=${encodeURIComponent(title)}`;
      const searchRes = await fetchImpl(searchUrl, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(10000) });
      if (!searchRes.ok) continue;
      const cards = extractCards(await searchRes.text());
      const card = cards.find(item => titleMatches(item.title, meta));
      if (!card) continue;
      const pageRes = await fetchImpl(card.url, { headers: { 'User-Agent': UA, Referer: searchUrl }, signal: AbortSignal.timeout(10000) });
      if (!pageRes.ok) continue;
      const pageHtml = await pageRes.text();
      const embedUrl = extractEmbed(pageHtml);
      if (!embedUrl) continue;
      const sourceTitle = card.title || strip(pageHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || title;
      const year = String(meta.year || '').match(/(?:19|20)\d{2}/)?.[0];
      const foundYear = sourceTitle.match(/(?:19|20)\d{2}/)?.[0];
      const context = createSourcePageContext({ meta, sourceId: 'filmi', url: card.url, title: sourceTitle, pageLoaded: true, titleMatched: true, yearMatched: !year || !foundYear || year === foundYear });
      const resolved = await resolveEmbed(embedUrl, { ...context, sourceId: 'filmi' });
      return (Array.isArray(resolved) ? resolved : []).map(stream => ({ ...stream, source: 'filmi', sourcePage: { ...context.sourcePage }, embed: stream.embed || { provider: new URL(embedUrl).hostname, title: stream.videoTitle || '', url: embedUrl } }));
    } catch (error) { if (deps.onError) deps.onError(error); }
  }
  return [];
}
module.exports = { scrapeFilmi, extractCards, extractEmbed, titleMatches };

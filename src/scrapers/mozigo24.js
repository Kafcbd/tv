'use strict';
const { createSourcePageContext } = require('../matching/source-page');
const { resolveAnyEmbed } = require('../utils/hosters');
const BASE_URL = 'https://mozigo24.hu';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
function decode(value) { return String(value || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/\\\//g, '/'); }
function norm(value) { return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function matches(movie, meta) {
  const got = norm(movie?.name); const targets = [meta.hungarianTitle, meta.englishTitle, ...(meta.searchTitles || [])].filter(Boolean).map(norm);
  const yearToken = String(meta.year || '').match(/(?:19|20)\d{2}/)?.[0];
  if (!got || !targets.some(t => got === t || (yearToken && got === t + ' ' + yearToken))) return false;
  const expected = String(meta.year || '').match(/(?:19|20)\d{2}/)?.[0];
  const actual = String(movie.release_date || movie.year || '').match(/(?:19|20)\d{2}/)?.[0];
  return !expected || !actual || expected === actual;
}
function parseJson(text) { const raw = String(text || '').trim(); const start = raw.indexOf('{'); if (start < 0) return null; try { return JSON.parse(raw.slice(start)); } catch { return null; } }
function getAttr(html, name) { const re = new RegExp(name + "=[\"']([^\"']+)[\"']", 'i'); return decode(String(html || '').match(re)?.[1] || ''); }
async function scrapeMozigo24(meta, deps = {}) {
  if (!meta || meta.type !== 'movie') return [];
  const fetchImpl = deps.fetch || global.fetch;
  const resolveEmbed = deps.resolveAnyEmbed || resolveAnyEmbed;
  const cookies = new Map();
  const headers = (referer = BASE_URL) => ({ 'User-Agent': UA, Accept: 'text/html,application/json,*/*', Referer: referer, 'X-Requested-With': 'XMLHttpRequest', ...(cookies.size ? { Cookie: [...cookies].map(([k,v]) => `${k}=${v}`).join('; ') } : {}) });
  try {
    const home = await fetchImpl(BASE_URL + '/', { headers: headers(), signal: AbortSignal.timeout(10000) });
    for (const item of (home.headers?.getSetCookie?.() || [])) { const pair = item.split(';')[0]; const i = pair.indexOf('='); if (i > 0) cookies.set(pair.slice(0, i), pair.slice(i + 1)); }
    if (!home.ok) return [];
    await home.text();
    const terms = [...new Set([meta.hungarianTitle, meta.englishTitle, ...(meta.searchTitles || [])].filter(Boolean))];
    for (const term of terms) {
      const searchUrl = `${BASE_URL}/api/v3/get-search-data?search=${encodeURIComponent(term)}`;
      const searchRes = await fetchImpl(searchUrl, { headers: headers(BASE_URL + '/'), signal: AbortSignal.timeout(10000) });
      if (!searchRes.ok) continue;
      const data = parseJson(await searchRes.text());
      const list = Array.isArray(data?.movieList) ? data.movieList : Array.isArray(data?.data?.movieList) ? data.data.movieList : [];
      const movie = list.find(item => matches(item, meta));
      if (!movie?.slug) continue;
      const pageUrl = `${BASE_URL}/watch/${encodeURIComponent(movie.slug)}.html`;
      const pageRes = await fetchImpl(pageUrl, { headers: headers(searchUrl), signal: AbortSignal.timeout(10000) });
      if (!pageRes.ok) continue;
      const pageHtml = await pageRes.text();
      let token = getAttr(pageHtml, 'data-video-url');
      let embedUrl = '';
      if (token) {
        const streamUrl = `${BASE_URL}/video/stream/${encodeURIComponent(token)}`;
        const streamRes = await fetchImpl(streamUrl, { headers: headers(pageUrl), signal: AbortSignal.timeout(10000) });
        if (streamRes.ok) {
          const streamText = await streamRes.text();
          const streamData = parseJson(streamText);
          embedUrl = streamData?.url || streamData?.data?.url || streamData?.video_url || '';
          if (!embedUrl) { const m = streamText.match(/https?:\\?\/\\?\/[^"'\\s]+/); if (m) embedUrl = decode(m[0]); }
        }
      }
      if (!embedUrl) { const frame = pageHtml.match(/<iframe\b[^>]*(?:src|data-src)=["']([^"']+)["']/i); embedUrl = frame?.[1] || ''; }
      if (!embedUrl) continue;
      try { embedUrl = new URL(decode(embedUrl), BASE_URL).href; } catch { continue; }
      const sourceTitle = String(movie.name || meta.hungarianTitle || meta.englishTitle || '');
      const expectedYear = String(meta.year || '').match(/(?:19|20)\d{2}/)?.[0];
      const actualYear = String(movie.release_date || movie.year || '').match(/(?:19|20)\d{2}/)?.[0];
      const context = createSourcePageContext({ meta, sourceId: 'mozigo24', url: pageUrl, title: sourceTitle, pageLoaded: true, titleMatched: true, yearMatched: !expectedYear || !actualYear || expectedYear === actualYear });
      const resolved = await resolveEmbed(embedUrl, { ...context, sourceId: 'mozigo24' });
      return (Array.isArray(resolved) ? resolved : []).map(stream => ({ ...stream, source: 'mozigo24', sourcePage: { ...context.sourcePage }, embed: stream.embed || { provider: new URL(embedUrl).hostname, title: stream.videoTitle || '', url: embedUrl } }));
    }
  } catch (error) { if (deps.onError) deps.onError(error); }
  return [];
}
module.exports = { scrapeMozigo24, matches, parseJson };

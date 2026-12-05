const { resolveVideaEmbed } = require('./filmezek');
const { isTitleMatch, checkPageMetadata } = require('./videa');

const BASE = 'https://filminvazio.cc';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

function decodeHtml(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#038;/g, '&').replace(/&#39;|&apos;/g, "'");
}
function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
async function getText(url, options = {}, timeout = 5000, debugLog = null) {
  try {
    const res = await fetch(url, {
      ...options,
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/json,*/*', ...(options.headers || {}) },
      signal: AbortSignal.timeout(timeout),
      redirect: 'follow'
    });
    const body = res.ok ? await res.text() : '';
    if (Array.isArray(debugLog)) debugLog.push({ url, status: res.status, bytes: body.length });
    return body;
  } catch (error) {
    if (Array.isArray(debugLog)) debugLog.push({ url, error: String(error.message || error) });
    throw error;
  }
}
function collectLinks(html) {
  const out = new Map();
  for (const m of String(html || '').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const u = new URL(decodeHtml(m[1]), BASE);
      const label = decodeHtml(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (!['filminvazio.cc', 'www.filminvazio.cc'].includes(u.hostname)) continue;
      if (!/^\/(?:sorozat|film|resz)\//i.test(u.pathname)) continue;
      out.set(u.pathname, { url: u.toString(), label });
    } catch {}
  }
  return [...out.values()];
}
function episodeUrl(seriesUrl, season, episode) {
  try {
    const slug = new URL(seriesUrl).pathname.split('/').filter(Boolean).pop();
    return slug ? BASE + '/resz/' + slug + '-' + season + 'x' + episode : '';
  } catch { return ''; }
}
function playerOptions(html) {
  const out = [];
  for (const tag of String(html || '').matchAll(/<[^>]+>/g)) {
    const t = tag[0];
    const post = (t.match(/\bdata-post=["']([^"']+)["']/i) || [])[1];
    const nume = (t.match(/\bdata-nume=["']([^"']+)["']/i) || [])[1];
    const type = (t.match(/\bdata-type=["']([^"']+)["']/i) || [])[1] || 'movie';
    if (post && nume && nume !== 'trailer') out.push({ post, nume, type });
  }
  return [...new Map(out.map(x => [x.post + ':' + x.nume + ':' + x.type, x])).values()].slice(0, 8);
}
function embedsFromResponse(raw) {
  const out = [];
  const add = x => {
    x = decodeHtml(String(x || '')).replace(/\\\//g, '/').trim();
    if (/^https?:\/\//i.test(x) && !out.includes(x)) out.push(x);
  };
  try {
    const j = JSON.parse(raw);
    add(j.embed_url || j.url || j.src);
    const html = j.embed_url || j.html || j.player || '';
    for (const m of String(html).matchAll(/(?:src|href)=["']([^"']+)["']/gi)) add(m[1]);
  } catch {
    add(raw);
    for (const m of String(raw).matchAll(/(?:src|href)=["']([^"']+)["']/gi)) add(m[1]);
  }
  return out;
}
async function getPlayerEmbeds(option, referer) {
  try {
    const body = new URLSearchParams({ action: 'doo_player_ajax', post: option.post, nume: option.nume, type: option.type });
    const raw = await getText(BASE + '/wp-admin/admin-ajax.php', {
      method: 'POST',
      headers: {
        'Referer': referer, 'Origin': BASE, 'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
      },
      body: body.toString()
    }, 5000);
    return embedsFromResponse(raw);
  } catch { return []; }
}

async function scrapeFilminvazio(meta) {
  const streams = [];
  const debugLog = Array.isArray(meta.debugLog) ? meta.debugLog : null;
  const title = meta.hungarianTitle || meta.englishTitle || '';
  if (!title) return streams;
  const series = Boolean(meta.season && meta.episode);
  const candidates = new Map();

  for (const term of [...new Set([title, meta.englishTitle].filter(Boolean))]) {
    try {
      const html = await getText(BASE + '/?s=' + encodeURIComponent(term), { headers: { Referer: BASE + '/' } }, 5000, debugLog);
      const links = collectLinks(html);
      if (debugLog) debugLog.push({ stage: 'search-links', term, count: links.length });
      for (const item of links) {
        const path = new URL(item.url).pathname;
        if (series ? !/^\/sorozat\//i.test(path) : !/^\/(?:film|resz)\//i.test(path)) continue;
        if (!item.label || isTitleMatch(title, item.label, meta.year, series)) candidates.set(item.url, item);
      }
    } catch {}
  }

  const pages = [];
  if (series) {
    for (const item of candidates.values()) {
      if (/^\/resz\//i.test(new URL(item.url).pathname)) pages.push(item.url);
      else pages.push(episodeUrl(item.url, meta.season, meta.episode));
    }
    const slug = normalize(title).replace(/\s+/g, '-');
    pages.push(BASE + '/resz/' + slug + '-' + meta.season + 'x' + meta.episode);
  } else {
    pages.push(...[...candidates.values()].map(x => x.url));
  }

  for (const pageUrl of [...new Set(pages.filter(Boolean))]) {
    try {
      const html = await getText(pageUrl, { headers: { Referer: BASE + '/' } }, 5500, debugLog);
      if (debugLog) debugLog.push({ stage: 'detail-page', url: pageUrl, bytes: html.length });
      if (!html || html.length < 500) continue;
      if (!series && !checkPageMetadata(html, meta).match) continue;

      const embeds = [];
      for (const m of html.matchAll(/<iframe\b[^>]*src=["']([^"']+)["']/gi)) embeds.push(decodeHtml(m[1]));
      const options = playerOptions(html);
      if (debugLog) debugLog.push({ stage: 'player-options', count: options.length, iframeCount: embeds.length });
      const optionResults = await Promise.all(options.map(o => getPlayerEmbeds(o, pageUrl)));
      for (const group of optionResults) embeds.push(...group);
      if (debugLog) debugLog.push({ stage: 'player-embeds', count: embeds.length, videaCount: embeds.filter(x => /videa\\.hu/i.test(x)).length });

      for (const embed of [...new Set(embeds)].filter(x => /videa\.hu/i.test(x))) {
        const found = await resolveVideaEmbed(embed).catch(() => []);
        for (const item of found || []) {
          if (!item.url || streams.some(s => s.url === item.url)) continue;
          const h = Number(item.height || 480);
          const q = h >= 1080 ? '1080p' : h >= 720 ? '720p' : h >= 480 ? '480p' : '360p';
          streams.push({
            name: '[HU] Filminvázió (Videa) ' + h + 'p',
            title: title + '\n🇭🇺 Filminvázió.cc • Videa • ' + h + 'p',
            url: item.url, quality: q, height: h, source: 'filminvazio',
            behaviorHints: { bingeGroup: 'hu-filminvazio-videa-' + q }
          });
        }
      }
      if (streams.length) break;
    } catch {}
  }
  return streams;
}
module.exports = { scrapeFilminvazio };

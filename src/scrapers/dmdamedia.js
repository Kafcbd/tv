/**
 * DMDAMedia Scraper (dmdamedia.hu)
 * Scrapes movies and series from dmdamedia.hu and resolves direct streams and hosters.
 * Supports Videa, Indavideo, Filemoon / Byse, VOE, Vidmoly, StreamRuby, and other major video hosters.
 */

const {
  extractVideaStreams,
  isValidRuntime,
  checkPageMetadata,
  extractCandidateYears,
  isTitleMatch,
  matchesEpisode
} = require('./videa');
const { extractIndavideoStreams } = require('./indavideo');
const { netmoziFetchWithRedirects } = require('./netmozi');
const { webcrypto } = require('node:crypto');
const { resolveAnyEmbed } = require('../utils/hosters');
const { createSourcePageContext } = require('../matching/source-page');

function normalize(str) {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inspectDMDAMediaVideoTitle(videoTitle, meta) {
  const title = String(videoTitle || '').trim();
  const season = Number(meta?.season) || null, episode = Number(meta?.episode) || null;
  if (!title || !season || !episode) return { accepted: true, reason: 'episode_page_provenance' };
  const patterns = [
    /\bs(\d{1,2})\s*e(\d{1,3})s?\b/i,
    /\b(\d{1,2})\s*x\s*(\d{1,3})\b/i,
    /\b(\d{1,2})\s*\.?\s*[eé]vad\b[\s\S]{0,40}?\b(\d{1,3})\s*\.?\s*r[eé]sz\b/i,
    /\bseason\s*(\d{1,2})\b[\s\S]{0,40}?\bepisode\s*(\d{1,3})\b/i
  ];
  let match = null;
  for (const re of patterns) { const m = title.match(re); if (m) { match = { season: Number(m[1]), episode: Number(m[2]), index: m.index }; break; } }
  let compact = false;
  if (!match) { const m = title.match(/^([a-z]{2,8})(\d{2})(\d{2})$/i); if (m) { match = { season: Number(m[2]), episode: Number(m[3]), index: 0 }; compact = true; } }
  if (match && (match.season !== season || match.episode !== episode)) return { accepted: false, reason: 'explicit_episode_mismatch', parsedSeason: match.season, parsedEpisode: match.episode };
  if (!compact) {
    const markerIndex = match ? match.index : title.length;
    const candidateLabel = title.slice(0, markerIndex)
      .replace(/^(?:renivideoa?|reni|videoa|online|magyarul)\s*/i, '')
      .replace(/[^a-z0-9áéíóöőúüű]+/gi, ' ').trim();
    const words = normalize(candidateLabel).split(' ').filter(Boolean);
    const targets = [meta?.hungarianTitle, meta?.englishTitle].filter(Boolean);
    const labelMatches = targets.some(target => isTitleMatch(target, candidateLabel, meta?.year, true));
    const genericWords = new Set(['videa','stream','video','magyar','szinkron','szinkronos','teljes','film','hd','full','online','episode','epizod','resz','evad','season','part']);
    const meaningful = words.filter(word => word.length >= 4 && !genericWords.has(word));
    if (meaningful.length > 0 && !labelMatches) {
      return { accepted: false, reason: 'explicit_other_series_title', foundSeries: candidateLabel, parsedSeason: match?.season, parsedEpisode: match?.episode };
    }
  }
  return { accepted: true, reason: match ? 'explicit_episode_match' : 'episode_page_provenance', parsedSeason: match?.season, parsedEpisode: match?.episode };
}

/**
 * Normalizes hoster URLs (Filemoon, Byse, VOE, Vidmoly, StreamRuby, etc.)
 */
function isSupportedDMDAMediaHosterUrl(embedUrl) {
  try {
    const raw = String(embedUrl || '').trim();
    const host = new URL(raw.startsWith('//') ? `https:${raw}` : raw).hostname.toLowerCase().replace(/^www\./, '');
    return /^(?:[a-z0-9-]+\.)*filemoon\.(?:to|sx|org|me)$/.test(host) ||
      /^byse[a-z0-9]*\.(?:com|to)$/.test(host) ||
      /^voe\.(?:sx|net|to|org)$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*vidmoly\.(?:me|to|net|biz|org)$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*(?:streamruby|rubystream|rubyvidhub)\.(?:com|xyz|buzz)$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*vinovo\.[a-z]{2,}$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*vidara\.[a-z]{2,}$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*(?:mixdrop|mxdrop)\.[a-z]{2,}$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*upstream\.[a-z]{2,}$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*(?:waaw|netu)\.[a-z]{2,}$/.test(host) ||
      /^(?:[a-z0-9-]+\.)*(?:dood|ds2play)\.[a-z]{2,}$/.test(host);
  } catch {
    return false;
  }
}

function formatDMDAMediaHosterStream(embedUrl, cleanTitle) {
  if (!embedUrl) return null;
  const locLower = embedUrl.toLowerCase();

  let hosterName = 'Hoster';
  let height = 720;
  let finalUrl = embedUrl.startsWith('//') ? 'https:' + embedUrl : embedUrl;

  // 1. Filemoon & Byse mirrors
  if (locLower.includes('filemoon') || locLower.includes('byse')) {
    hosterName = locLower.includes('byse') && !locLower.includes('filemoon') ? 'Byse' : 'Filemoon';
    height = 720;
    const fMatch = embedUrl.match(/(?:filemoon\.(?:to|sx|org|me)|byse[a-z0-9]*\.(?:com|to))\/(?:d\/|e\/)?([a-zA-Z0-9]+)/i);
    if (fMatch) {
      finalUrl = embedUrl.startsWith('http') ? embedUrl : 'https:' + embedUrl;
    }
  }
  // 2. VOE
  else if (locLower.includes('voe.sx') || locLower.includes('voe.')) {
    hosterName = 'VOE';
    height = 1080;
    const voeMatch = embedUrl.match(/voe\.(?:sx|net|to|org)\/(?:e\/)?([a-zA-Z0-9]+)/i);
    if (voeMatch) finalUrl = `https://voe.sx/e/${voeMatch[1]}`;
  }
  // 3. Vidmoly
  else if (locLower.includes('vidmoly')) {
    hosterName = 'Vidmoly';
    height = 720;
    const vMatch = embedUrl.match(/vidmoly\.(?:me|to|net|biz|org)\/(?:embed-|w\/|v\/|dl\/)?([0-9a-zA-Z]+)/i);
    if (vMatch) finalUrl = `https://vidmoly.me/embed-${vMatch[1]}.html`;
  }
  // 4. StreamRuby
  else if (locLower.includes('streamruby') || locLower.includes('rubystream') || locLower.includes('rubyvidhub')) {
    hosterName = 'StreamRuby';
    height = 720;
    const sMatch = embedUrl.match(/(?:streamruby|sruby|rubystream|rubyvidhub)\.(?:com|xyz|buzz)\/(?:embed-|e\/|d\/)?([a-zA-Z0-9]+)/i);
    if (sMatch) finalUrl = `https://streamruby.com/embed-${sMatch[1]}.html`;
  }
  // 5. Vinovo
  else if (locLower.includes('vinovo')) {
    hosterName = 'Vinovo';
    height = 720;
  }
  // 6. Vidara
  else if (locLower.includes('vidara')) {
    hosterName = 'Vidara';
    height = 720;
  }
  // 7. Mixdrop
  else if (locLower.includes('mixdrop') || locLower.includes('mxdrop')) {
    hosterName = 'Mixdrop';
    height = 720;
  }
  // 8. Upstream
  else if (locLower.includes('upstream')) {
    hosterName = 'Upstream';
    height = 720;
  }
  // 9. Waaw / Netu
  else if (locLower.includes('waaw') || locLower.includes('netu')) {
    hosterName = 'Netu / Waaw';
    height = 720;
  }
  // 10. DoodStream
  else if (locLower.includes('dood') || locLower.includes('ds2play')) {
    hosterName = 'DoodStream';
    height = 720;
  }
  // 11. Generic fallback
  else {
    try {
      const u = new URL(finalUrl);
      hosterName = u.hostname.replace(/^www\./, '');
    } catch (e) {
      hosterName = 'Hoster';
    }
  }

  const qualBadge = height >= 1080 ? '1080p FHD' : '720p HD';
  return {
    name: `[HU] DMDAMedia (${hosterName}) ${qualBadge}`,
    title: `${cleanTitle} [${qualBadge}]\n🇭🇺 DMDAMedia / ${hosterName} • Szinkron • Közvetlen Lejátszó`,
    url: finalUrl,
    externalUrl: finalUrl,
    playerUrl: finalUrl,
    quality: height >= 1080 ? '1080p' : '720p',
    height: height,
    source: 'dmdamedia',
    behaviorHints: { bingeGroup: `hu-dmdamedia-${hosterName.toLowerCase()}` }
  };
}

const EXCLUDED_PATHS = new Set([
  '/filmek', '/sorozatok', '/hirek', '/kapcsolat', '/belepes',
  '/regisztracio', '/kereses', '/top-filmek', '/top-sorozatok',
  '/rolunk', '/kategoria', '/szineszek', '/cdn-cgi'
]);

/**
 * Cloudflare-bypassing request for DMDAMedia using TLS session ticket suppression
 */
async function dmdaRequest(targetUrl, options = {}, clientIp = null) {
  const diagnostic = (event, details = {}) => {
    if (Array.isArray(options.diagnostics)) options.diagnostics.push({ event, url: targetUrl, ...details });
  };
  // DMDAMedia canonicalizes between www/non-www and may redirect detail pages.
  // Follow those redirects in the TLS client instead of treating the first 301
  // as an empty response. The shared helper also preserves the request method
  // and referer semantics across redirects.
  try {
    const res = await netmoziFetchWithRedirects(
      targetUrl,
      {
        ...options,
        referer: options.referer || options.headers?.Referer || options.headers?.referer,
        clientIp
      },
      new Map(),
      4
    );
    diagnostic('tls_response', { status: res?.statusCode, length: res?.body?.length || 0 });
    if (res && res.statusCode === 200 && res.body && res.body.length > 50) {
      console.warn('[DMDAMedia] TLS response', targetUrl, res.statusCode, res.body.length, res.body.slice(0, 100).replace(/\\s+/g, ' '));
      return res.body;
    }
    console.warn('[DMDAMedia] TLS non-200/empty', targetUrl, res?.statusCode, res?.body?.length || 0, res?.body?.slice(0, 100)?.replace(/\\s+/g, ' '));
  } catch (e) { diagnostic('tls_error', { error: e?.message || String(e) }); }

  // Standard fetch fallback (also follows redirects automatically).
  try {
    const fRes = await fetch(targetUrl, {
      method: options.method || 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        ...(options.headers || {})
      },
      body: options.body,
      redirect: 'follow',
      signal: AbortSignal.timeout(5000)
    });
    if (fRes.ok) { const body = await fRes.text(); diagnostic('fetch_response', { status: fRes.status, length: body.length }); console.warn('[DMDAMedia] fetch response', targetUrl, fRes.status, body.length, body.slice(0, 100).replace(/\\s+/g, ' ')); return body; }
    diagnostic('fetch_non_200', { status: fRes.status }); console.warn('[DMDAMedia] fetch non-200', targetUrl, fRes.status);
  } catch (e) { diagnostic('fetch_error', { error: e?.message || String(e) }); console.warn('[DMDAMedia] fetch error', targetUrl, e?.message || String(e)); }

  return null;
}
function extractDMDAMediaVideaCode(embedUrl) {
  if (!embedUrl) return null;
  const raw = String(embedUrl).trim().replace(/&amp;/gi, '&');
  // Accept Videa's player URL even when v= is not the first query parameter.
  // Avoid relying on a global URL constructor in constrained runtimes.
  const playerMatch = raw.match(/^(?:https?:)?\/\/(?:[a-z0-9-]+\.)*videa\.hu\/player\/?(?:\?[^#]*)?(?:#.*)?$/i);
  if (!playerMatch) return null;
  const query = raw.split('?')[1] || '';
  const value = query.split('#')[0].match(/(?:^|&)v=([a-zA-Z0-9]{16})(?:&|$)/);
  return value ? value[1] : null;
}

function extractDMDAMediaIframeUrls(html) {
  const urls = [];
  for (const tag of String(html || '').matchAll(/<iframe\b[^>]*>/gi)) {
    const attr = tag[0].match(/\b(?:src|data-src|data-lazy-src)=["']([^"']+)["']/i);
    if (!attr) continue;
    const value = attr[1].replace(/&amp;/gi, '&').trim();
    if (value) urls.push(value);
  }
  return [...new Set(urls)];
}


function isByseHosterUrl(embedUrl) {
  try {
    const raw = String(embedUrl || '').trim();
    const parsed = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    return /^byse[a-z0-9]*\.(?:com|to)$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

async function extractByseStreams(embedUrl, diagnostics = null) {
  const diag = (event, details = {}) => { if (Array.isArray(diagnostics)) diagnostics.push({ event, ...details }); };
  try {
    const raw = String(embedUrl || '').trim();
    const parsed = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    const idMatch = parsed.pathname.match(/^\/e\/([a-z0-9_-]+)/i);
    if (!/^byse[a-z0-9]*\.(?:com|to)$/i.test(parsed.hostname) || !idMatch) {
      diag('byse_invalid_embed_url', { url: raw });
      return null;
    }
    const videoCode = idMatch[1];
    const apiUrl = `${parsed.origin}/api/videos/${encodeURIComponent(videoCode)}/`;
    diag('byse_api_request', { url: apiUrl });
    const response = await fetch(apiUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        'Referer': raw,
        'Accept': 'application/json, text/plain, */*'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      diag('byse_api_http_error', { status: response.status, videoCode });
      return null;
    }
    const video = await response.json();
    const playback = video?.playback;
    diag('byse_video_metadata', {
      videoCode,
      videoTitle: video?.title || null,
      duration: Number(video?.duration_seconds) || 0,
      playbackAvailable: Boolean(playback)
    });
    if (!playback || !Array.isArray(playback.key_parts) || !playback.payload || !playback.iv) {
      diag('byse_playback_missing', { videoCode, reason: 'Missing encrypted playback configuration.' });
      return null;
    }
    if (playback.expires_at && Date.parse(playback.expires_at) <= Date.now()) {
      diag('byse_playback_expired', { videoCode, expiresAt: playback.expires_at });
      return null;
    }

    const keyParts = playback.key_parts;
    const version = Number(playback.version);
    let selectedParts = keyParts;
    if (Number.isInteger(version) && version >= 1 && version <= 20) {
      const firstIndex = version;
      const secondIndex = 31 - version;
      if (firstIndex >= 1 && secondIndex >= 1 && firstIndex <= keyParts.length && secondIndex <= keyParts.length) {
        selectedParts = [keyParts[firstIndex - 1], keyParts[secondIndex - 1]];
      }
    }
    const decodeBase64Url = value => Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const keyBytes = Buffer.concat(selectedParts.filter(x => typeof x === 'string' && x.length > 0).map(decodeBase64Url));
    const iv = decodeBase64Url(playback.iv);
    const encryptedPayload = decodeBase64Url(playback.payload);
    if (keyBytes.length !== 32 || iv.length !== 12 || encryptedPayload.length < 17) {
      diag('byse_playback_invalid_crypto', { videoCode, keyLength: keyBytes.length, ivLength: iv.length, payloadLength: encryptedPayload.length });
      return null;
    }

    const cryptoApi = globalThis.crypto?.subtle ? globalThis.crypto : webcrypto;
    const key = await cryptoApi.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
    const plaintext = await cryptoApi.subtle.decrypt({ name: 'AES-GCM', iv }, key, encryptedPayload);
    const decoded = JSON.parse(Buffer.from(plaintext).toString('utf8'));
    const rawSources = Array.isArray(decoded?.sources) ? decoded.sources : [];
    const sources = rawSources
      .filter(source => typeof source?.url === 'string' && /^https?:\/\//i.test(source.url))
      .map(source => ({
        name: source.quality || 'Byse HLS',
        height: Number(source.height) || 720,
        url: source.url,
        mimeType: source.mime_type || '',
        headers: source.headers && typeof source.headers === 'object'
          ? Object.fromEntries(Object.entries(source.headers).filter(([key, value]) =>
              /^(referer|origin|user-agent)$/i.test(key) &&
              typeof value === 'string' && value.length <= 2048
            ))
          : {},
        videoTitle: video.title || 'Byse video',
        duration: Number(video.duration_seconds) || 0
      }));
    diag('byse_sources_found', {
      videoCode,
      videoTitle: video.title || null,
      duration: Number(video.duration_seconds) || 0,
      sourceCount: sources.length,
      qualities: sources.map(source => source.height)
    });
    return { videoTitle: video.title || 'Byse video', duration: Number(video.duration_seconds) || 0, sources, videoCode, embedUrl: raw };
  } catch (error) {
    diag('byse_resolver_error', { error: error?.message || String(error) });
    return null;
  }
}

async function scrapeDMDAMedia(meta) {
  const streams = [];
  const hu = meta.hungarianTitle || meta.englishTitle;
  if (!hu) return streams;
  const clientIp = meta.clientIp || null;
  const diagnostics = Array.isArray(meta.diagnostics) ? meta.diagnostics : null;
  const diag = (event, details = {}) => { if (diagnostics) diagnostics.push({ event, ...details }); };
  console.warn('[DMDAMedia] start', { title: hu, englishTitle: meta.englishTitle, type: meta.type, season: meta.season, episode: meta.episode, year: meta.year });

  const searchQueries = new Set();
  searchQueries.add(hu.trim());

  if (meta.englishTitle) {
    searchQueries.add(meta.englishTitle.trim());
  }

  // If title has a dash, e.g. "Wild Wild West - Vadiúj vadnyugat"
  if (hu.includes(' - ')) {
    const parts = hu.split(' - ').map(p => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (part.length >= 3) searchQueries.add(part);
    }
  }

  for (const q of searchQueries) {
    try {
      const isSeries = Boolean(meta.season && meta.episode);
      const body = new URLSearchParams({ search: q }).toString();
      const html = await dmdaRequest('https://dmdamedia.hu/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body,
        diagnostics
      }, clientIp);

      if (!html) continue;

      const links = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => ({
          url: m[1].split('?')[0],
          title: m[2].replace(/<[^>]+>/g, '').trim()
        }))
        .filter(l => {
          if (!l.url.startsWith('/') || l.url.length <= 2) return false;
          if (EXCLUDED_PATHS.has(l.url.toLowerCase())) return false;
          if (l.url.startsWith('/kategoria') || l.url.startsWith('/szineszek') || l.url.startsWith('/cdn-cgi')) return false;
          return true;
        });

      // Prefer links containing _film or _sorozat, or matching target title + ±1 year
      const normTarget = normalize(hu);
      const targetYear = meta.year ? parseInt(meta.year, 10) : null;

      const scored = [];
      for (const item of links) {
        if (!isSeries && targetYear) {
          const candYears = extractCandidateYears(item.title, hu);
          if (candYears.length > 0 && !candYears.some(cy => Math.abs(cy - targetYear) <= 1)) {
            continue;
          }
        }

        let score = 0;
        const cleanCand = item.title
          .replace(/^(?:Film|Sorozat)\s+(?:[0-9.]+\s+)?/i, '')
          .replace(/\s+\d{4}$/, '')
          .trim();
        const normItem = normalize(cleanCand || item.title);
        if (normItem === normTarget) score += 100;
        else if (isTitleMatch(hu, cleanCand || item.title, meta.year, isSeries)) score += 50;

        if (!isSeries && targetYear) {
          const candYears = extractCandidateYears(item.title, hu);
          if (candYears.some(cy => Math.abs(cy - targetYear) <= 1)) score += 40;
        }

        if (isSeries && item.url.includes('_sorozat')) score += 30;
        if (!isSeries && item.url.includes('_film')) score += 30;

        if (score >= 50) {
          scored.push({ ...item, score });
        }
      }

      if (scored.length === 0) { diag('no_slug_candidate', { query: q, slug, isSeries }); console.warn('[DMDAMedia] no slug candidate', { q, slug, isSeries }); continue; }
      console.warn('[DMDAMedia] candidates', scored.map(x => x.url));
      scored.sort((a, b) => b.score - a.score);
      const candidates = scored.slice(0, 3);

      await Promise.all(candidates.map(async (item) => {
        let targetUrl = `https://dmdamedia.hu${item.url}`;

        // If series, navigate to specific season & episode
        if (meta.season && meta.episode) {
          const s = meta.season;
          const e = meta.episode;
          targetUrl = `https://dmdamedia.hu${item.url}/${s}.evad/${e}.resz`;
        }

        try {
          diag('request_page', { url: targetUrl });
          const pageHtml = await dmdaRequest(targetUrl, { diagnostics }, clientIp);
          if (!pageHtml) { diag('empty_page', { url: targetUrl }); console.warn('[DMDAMedia] empty page', targetUrl); return; }
          diag('page_received', { url: targetUrl, length: pageHtml.length });

          const pageCheck = checkPageMetadata(pageHtml, meta);
          diag('page_metadata', { url: targetUrl, ...pageCheck });
          const pageTitle = (pageHtml.split('<title')[1] || '').split('</title>')[0] || '';
          console.warn('[DMDAMedia] page parsed', { url: targetUrl, length: pageHtml.length, pageCheck, title: pageTitle.replace(/<[^>]+>/g, '').slice(0, 120) });
          if (!isSeries && !pageCheck.match) { diag('dmdamedia_page_rejected', { requestedTitle: hu, foundTitle: pageTitle.replace(/<[^>]+>/g, '').trim(), reason: pageCheck.reason || 'page_metadata_mismatch' }); return; }

          const iframes = extractDMDAMediaIframeUrls(pageHtml);

          // Also check server tabs (?a=filemoon#lejatszo, ?a=inda#lejatszo, ?a=videa#lejatszo, etc.)
          const tabMatches = [...pageHtml.matchAll(/href=["'](\?a=[^"'#]+)(?:#[^"']*)?["']/gi)].map(m => m[1]);
          const uniqueTabs = [...new Set(tabMatches)].slice(0, 8);
          diag('embeds_and_tabs', { iframeCount: iframes.length, tabs: uniqueTabs });
          console.warn('[DMDAMedia] embeds and tabs', { iframeCount: iframes.length, tabs: uniqueTabs });

          if (uniqueTabs.length > 0) {
            await Promise.all(uniqueTabs.map(async (tab) => {
              try {
                const tabUrl = targetUrl + tab;
                diag('request_hoster_tab', { url: tabUrl });
                const tHtml = await dmdaRequest(tabUrl, { diagnostics }, clientIp);
                diag(tHtml ? 'hoster_tab_received' : 'hoster_tab_empty', { url: tabUrl, length: tHtml?.length || 0 });
                if (tHtml) {
                  const tIframes = extractDMDAMediaIframeUrls(tHtml);
                  for (const ti of tIframes) {
                    if (!iframes.includes(ti)) iframes.push(ti);
                  }
                }
              } catch (e) {}
            }));
          }

          if (iframes.length === 0) diag('dmdamedia_no_iframe', { requestedTitle: hu, foundTitle: pageTitle.replace(/<[^>]+>/g, '').trim(), reason: 'No iframe found on episode page or selected hoster tabs.' });

          const seenUrls = new Set();
          let cleanItemTitle = (item.title || hu)
            .replace(/\r?\n/g, ' ')
            .replace(/\s+/g, ' ')
            .replace(/^(?:Film|Sorozat)\s+(?:[0-9.]+\s+)?/i, '')
            .replace(/\s+((?:19|20)\d{2})\s+\d$/, ' $1')
            .trim();
          if (!cleanItemTitle || cleanItemTitle.length < 2) cleanItemTitle = hu;
          const candidateTitleMatched = normalize(cleanItemTitle) === normalize(hu) || isTitleMatch(hu, cleanItemTitle, meta.year, isSeries) || (meta.englishTitle && isTitleMatch(meta.englishTitle, cleanItemTitle, meta.year, isSeries));
          const routePath = new URL(targetUrl).pathname.toLowerCase();
          const episodeRouteVerified = Boolean(isSeries &&
            routePath.includes('/' + Number(meta.season) + '.evad/' + Number(meta.episode) + '.resz'));
          for (const ifr of iframes) {
            let iframeSrc = ifr.startsWith('//') ? 'https:' + ifr : ifr;
            if (seenUrls.has(iframeSrc)) continue;
            seenUrls.add(iframeSrc);

            // Accept Videa's v= parameter regardless of query parameter order.
            const vcode = extractDMDAMediaVideaCode(iframeSrc);
            diag('iframe_found', { url: iframeSrc.slice(0, 180), videaCodeFound: Boolean(vcode) });
            console.warn('[DMDAMedia] iframe', iframeSrc.slice(0, 180), 'vcode=', vcode || 'none');
            if (vcode) {
              const vData = await extractVideaStreams(vcode, diagnostics);
              if (!vData) {
                const resolverEvent = diagnostics?.slice().reverse().find(entry =>
                  ['videa_deleted_video', 'videa_noembed_detected', 'videa_sources_missing', 'videa_resolver_error'].includes(entry.event)
                );
                const reason = resolverEvent?.event === 'videa_deleted_video'
                  ? 'A Videa-feltöltést törölték (Deleted video! 999).'
                  : resolverEvent?.event === 'videa_noembed_detected'
                    ? 'A Videa letiltja a beágyazott lejátszást; a fcode-fallback sem adott streamet.'
                    : resolverEvent?.reason || resolverEvent?.error || 'A Videa nem adott lejátszható streamet.';
                diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: resolverEvent?.error || null, reason });
                continue;
              }
              if (!Array.isArray(vData.sources) || vData.sources.length === 0) {
                diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: 'The Videa resolver returned an empty source list.' });
                continue;
              }
              if (!isValidRuntime(vData.duration, meta)) {
                diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: `runtime_mismatch: duration=${vData.duration}, expectedMinutes=${meta.runtimeMinutes}` });
                diag('videa_rejected_runtime', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: 'runtime_mismatch', duration: vData.duration, runtimeMinutes: meta.runtimeMinutes });
                continue;
              }
              // Keep embed metadata separate; source-page provenance is authoritative for aggregators.
              if (isSeries) diag('videa_episode_embed_title_observed', { requestedTitle: hu, foundTitle: vData.videoTitle || null, ...inspectDMDAMediaVideoTitle(vData.videoTitle, meta) });
              const vStreams = vData?.sources || [];
              diag('videa_resolved', { code: vcode, title: vData?.videoTitle || null, sourceCount: vStreams.length });
              for (const vs of vStreams) {
                const qualLabel = vs.height >= 1080 ? '1080p FHD' : vs.height >= 720 ? '720p HD' : `${vs.height}p`;
                streams.push({
                  name: `[HU] DMDAMedia ${qualLabel}`,
                  title: `${cleanItemTitle}\n🇭🇺 DMDAMedia (Videa) • ${qualLabel} • Szinkron`,
                  url: vs.url,
                  quality: vs.height >= 1080 ? '1080p' : vs.height >= 720 ? '720p' : '480p',
                  height: vs.height,
                  source: 'dmdamedia',
                  sourcePage: { ...sourceContext.sourcePage },
                  embed: { provider: 'videa', title: vData.videoTitle || '', url: iframeSrc },
                  yearVerified: Boolean(pageCheck?.match)
                });
              }
            } else if (/videa\\.hu|videakid\\.hu|indavideo\\.hu|ok\\.ru|rpm(?:share|stream|vid)/i.test(iframeSrc) || isSupportedDMDAMediaHosterUrl(iframeSrc)) {
              if (isByseHosterUrl(iframeSrc)) {
                const byseData = await extractByseStreams(iframeSrc, diagnostics);
                if (byseData?.sources?.length) {
                  if (!isValidRuntime(byseData.duration, meta)) {
                    diag('byse_stream_discarded', { requestedTitle: hu, foundTitle: byseData.videoTitle, reason: 'runtime_mismatch', duration: byseData.duration, runtimeMinutes: meta.runtimeMinutes });
                    continue;
                  }
                  if (isSeries) diag('byse_episode_embed_title_observed', { requestedTitle: hu, foundTitle: byseData.videoTitle, ...inspectDMDAMediaVideoTitle(byseData.videoTitle, meta) });
                  for (const source of byseData.sources) {
                    const height = source.height || 720;
                    const qualLabel = height >= 1080 ? '1080p FHD' : height >= 720 ? '720p HD' : `${height}p`;
                    streams.push({
                      name: `[HU] DMDAMedia (Byse HLS) ${qualLabel}`,
                      title: `${cleanItemTitle}\n🇭🇺 DMDAMedia (Byse HLS) • ${qualLabel} • Szinkron`,
                      // Keep the signed CDN URL behind our server-side HLS proxy.
                      // This avoids Android DNS/CDN quirks and applies the browser headers
                      // required by Byse to both playlists and media segments.
                      url: meta.hostUrl
                        ? (() => {
                            const proxyParams = new URLSearchParams({
                              code: byseData.videoCode,
                              quality: String(height),
                              base: source.url,
                              url: source.url,
                              ref: byseData.embedUrl,
                              headers: Buffer.from(JSON.stringify(source.headers || {})).toString('base64url')
                            });
                            return String(meta.hostUrl).replace(/\/+$/, '') + '/proxy/byse?' + proxyParams.toString();
                          })()
                        : source.url,
                      quality: height >= 1080 ? '1080p' : height >= 720 ? '720p' : '480p',
                      height,
                      source: 'dmdamedia',
                      sourcePage: { ...sourceContext.sourcePage },
                      embed: { provider: 'byse', title: byseData.videoTitle || '', url: iframeSrc },
                      behaviorHints: { bingeGroup: 'hu-dmdamedia-byse' }
                    });
                  }
                  diag('byse_resolved', { requestedTitle: hu, foundTitle: byseData.videoTitle, sourceCount: byseData.sources.length });
                  continue;
                }
              }
              const resolvedHosterStreams = await resolveAnyEmbed(iframeSrc, sourceContext);
              if (resolvedHosterStreams.length > 0) {
                for (const resolved of resolvedHosterStreams) streams.push({ ...resolved, source: 'dmdamedia' });
                continue;
              }
              const hosterStream = formatDMDAMediaHosterStream(iframeSrc, cleanItemTitle);
              if (hosterStream) {
                const hosterLabel = hosterStream.title.split('DMDAMedia / ')[1]?.split(' • ')[0] || 'Hoster';
                if (/vidara/i.test(iframeSrc)) {
                  try {
                    const probe = await fetch(iframeSrc, {
                      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' },
                      redirect: 'follow',
                      signal: AbortSignal.timeout(6000)
                    });
                    const probeHtml = await probe.text();
                    const challengeDetected = /cloudflare|captcha|just a moment|access denied/i.test(probeHtml);
                    const hasMediaUrl = /\.(?:mp4|m3u8|mpd)(?:[?#]|$)/i.test(probeHtml);
                    diag('dmdamedia_hoster_probe', {
                      requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name,
                      status: probe.status, ok: probe.ok, challengeDetected, hasMediaUrl,
                      finalUrl: probe.url, htmlLength: probeHtml.length
                    });
                    if (challengeDetected && !hasMediaUrl) {
                      diag('dmdamedia_hoster_stream_discarded', {
                        requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name,
                        reason: 'vidara_challenge_without_media_url'
                      });
                      continue;
                    }
                  } catch (probeError) {
                    diag('dmdamedia_hoster_probe_error', {
                      requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name,
                      reason: probeError?.message || String(probeError)
                    });
                  }
                }
                streams.push({
                  ...hosterStream,
                  sourcePage: { ...sourceContext.sourcePage },
                  embed: { provider: hosterLabel.toLowerCase(), title: '', url: iframeSrc },
                  title: `${cleanItemTitle}\n🇭🇺 DMDAMedia (${hosterLabel}) • 720p • Szinkron`
                });
                diag('dmdamedia_hoster_stream', { requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name, url: iframeSrc });
              }
            } else {
              diag('dmdamedia_unsupported_hoster', { requestedTitle: hu, foundTitle: cleanItemTitle, reason: 'Unsupported iframe host.', url: iframeSrc });
            }
          }
        } catch (e) {
          diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: null, reason: e?.message || String(e) });
          diag('candidate_processing_error', { url: item.url, requestedTitle: hu, foundTitle: null, reason: e?.message || String(e), error: e?.stack || e?.message || String(e) });
          console.warn('[DMDAMedia] candidate processing error', item.url, e?.stack || e?.message || String(e));
        }
      }));

      if (streams.length > 0) break;
    } catch (e) { diag('query_error', { error: e?.message || String(e) }); }
  }

  diag('scrape_finished', { streamCount: streams.length });
  return streams;
}

module.exports = {
  scrapeDMDAMedia,
  formatDMDAMediaHosterStream,
  isSupportedDMDAMediaHosterUrl,
  isByseHosterUrl,
  extractByseStreams,
  extractDMDAMediaVideaCode,
  extractDMDAMediaIframeUrls,
  inspectDMDAMediaVideoTitle
};
, 'i').test(new URL(targetUrl).pathname));
          const sourceContext = createSourcePageContext({ sourceId: 'dmdamedia', url: targetUrl, title: cleanItemTitle, meta, pageLoaded: true, titleMatched: Boolean(candidateTitleMatched), season: meta.season, episode: meta.episode, seasonMatched: episodeRouteVerified, episodeMatched: episodeRouteVerified, yearMatched: Boolean(pageCheck?.match) });

          for (const ifr of iframes) {
            let iframeSrc = ifr.startsWith('//') ? 'https:' + ifr : ifr;
            if (seenUrls.has(iframeSrc)) continue;
            seenUrls.add(iframeSrc);

            // Accept Videa's v= parameter regardless of query parameter order.
            const vcode = extractDMDAMediaVideaCode(iframeSrc);
            diag('iframe_found', { url: iframeSrc.slice(0, 180), videaCodeFound: Boolean(vcode) });
            console.warn('[DMDAMedia] iframe', iframeSrc.slice(0, 180), 'vcode=', vcode || 'none');
            if (vcode) {
              const vData = await extractVideaStreams(vcode, diagnostics);
              if (!vData) {
                const resolverEvent = diagnostics?.slice().reverse().find(entry =>
                  ['videa_deleted_video', 'videa_noembed_detected', 'videa_sources_missing', 'videa_resolver_error'].includes(entry.event)
                );
                const reason = resolverEvent?.event === 'videa_deleted_video'
                  ? 'A Videa-feltöltést törölték (Deleted video! 999).'
                  : resolverEvent?.event === 'videa_noembed_detected'
                    ? 'A Videa letiltja a beágyazott lejátszást; a fcode-fallback sem adott streamet.'
                    : resolverEvent?.reason || resolverEvent?.error || 'A Videa nem adott lejátszható streamet.';
                diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: resolverEvent?.error || null, reason });
                continue;
              }
              if (!Array.isArray(vData.sources) || vData.sources.length === 0) {
                diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: 'The Videa resolver returned an empty source list.' });
                continue;
              }
              if (!isValidRuntime(vData.duration, meta)) {
                diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: `runtime_mismatch: duration=${vData.duration}, expectedMinutes=${meta.runtimeMinutes}` });
                diag('videa_rejected_runtime', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: 'runtime_mismatch', duration: vData.duration, runtimeMinutes: meta.runtimeMinutes });
                continue;
              }
              if (isSeries) {
                const titleCheck = inspectDMDAMediaVideoTitle(vData.videoTitle, meta);
                if (!titleCheck.accepted) {
                  diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: titleCheck.reason, ...titleCheck });
                  diag('videa_rejected_episode_or_series', { requestedTitle: hu, foundTitle: vData.videoTitle || null, ...titleCheck });
                  continue;
                }
                diag('videa_episode_provenance_accepted', { requestedTitle: hu, foundTitle: vData.videoTitle || null, reason: titleCheck.reason });
              } else if (vData.videoTitle && meta.type === 'movie') {
                const titleMatches = isTitleMatch(hu, vData.videoTitle, meta.year, false) ||
                  (meta.englishTitle && isTitleMatch(meta.englishTitle, vData.videoTitle, meta.year, false));
                if (!titleMatches) {
                  diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: vData.videoTitle, reason: 'movie_title_mismatch' });
                  continue;
                }
              }
              const vStreams = vData?.sources || [];
              diag('videa_resolved', { code: vcode, title: vData?.videoTitle || null, sourceCount: vStreams.length });
              for (const vs of vStreams) {
                const qualLabel = vs.height >= 1080 ? '1080p FHD' : vs.height >= 720 ? '720p HD' : `${vs.height}p`;
                streams.push({
                  name: `[HU] DMDAMedia ${qualLabel}`,
                  title: `${cleanItemTitle}\n🇭🇺 DMDAMedia (Videa) • ${qualLabel} • Szinkron`,
                  url: vs.url,
                  quality: vs.height >= 1080 ? '1080p' : vs.height >= 720 ? '720p' : '480p',
                  height: vs.height,
                  source: 'dmdamedia',
                  yearVerified: true
                });
              }
            } else if (isSupportedDMDAMediaHosterUrl(iframeSrc)) {
              if (isByseHosterUrl(iframeSrc)) {
                const byseData = await extractByseStreams(iframeSrc, diagnostics);
                if (byseData?.sources?.length) {
                  if (!isValidRuntime(byseData.duration, meta)) {
                    diag('byse_stream_discarded', { requestedTitle: hu, foundTitle: byseData.videoTitle, reason: 'runtime_mismatch', duration: byseData.duration, runtimeMinutes: meta.runtimeMinutes });
                    continue;
                  }
                  if (isSeries) {
                    const titleCheck = inspectDMDAMediaVideoTitle(byseData.videoTitle, meta);
                    if (!titleCheck.accepted) {
                      diag('byse_stream_discarded', { requestedTitle: hu, foundTitle: byseData.videoTitle, reason: titleCheck.reason, ...titleCheck });
                      continue;
                    }
                  } else if (meta.type === 'movie') {
                    const movieMatch = isTitleMatch(hu, byseData.videoTitle, meta.year, false) ||
                      (meta.englishTitle && isTitleMatch(meta.englishTitle, byseData.videoTitle, meta.year, false));
                    if (!movieMatch) {
                      diag('byse_stream_discarded', { requestedTitle: hu, foundTitle: byseData.videoTitle, reason: 'movie_title_mismatch' });
                      continue;
                    }
                  }
                  for (const source of byseData.sources) {
                    const height = source.height || 720;
                    const qualLabel = height >= 1080 ? '1080p FHD' : height >= 720 ? '720p HD' : `${height}p`;
                    streams.push({
                      name: `[HU] DMDAMedia (Byse HLS) ${qualLabel}`,
                      title: `${cleanItemTitle}\n🇭🇺 DMDAMedia (Byse HLS) • ${qualLabel} • Szinkron`,
                      // Keep the signed CDN URL behind our server-side HLS proxy.
                      // This avoids Android DNS/CDN quirks and applies the browser headers
                      // required by Byse to both playlists and media segments.
                      url: meta.hostUrl
                        ? (() => {
                            const proxyParams = new URLSearchParams({
                              code: byseData.videoCode,
                              quality: String(height),
                              base: source.url,
                              url: source.url,
                              ref: byseData.embedUrl,
                              headers: Buffer.from(JSON.stringify(source.headers || {})).toString('base64url')
                            });
                            return String(meta.hostUrl).replace(/\/+$/, '') + '/proxy/byse?' + proxyParams.toString();
                          })()
                        : source.url,
                      quality: height >= 1080 ? '1080p' : height >= 720 ? '720p' : '480p',
                      height,
                      source: 'dmdamedia',
                      behaviorHints: { bingeGroup: 'hu-dmdamedia-byse' }
                    });
                  }
                  diag('byse_resolved', { requestedTitle: hu, foundTitle: byseData.videoTitle, sourceCount: byseData.sources.length });
                  continue;
                }
              }
              const hosterStream = formatDMDAMediaHosterStream(iframeSrc, cleanItemTitle);
              if (hosterStream) {
                const hosterLabel = hosterStream.title.split('DMDAMedia / ')[1]?.split(' • ')[0] || 'Hoster';
                if (/vidara/i.test(iframeSrc)) {
                  try {
                    const probe = await fetch(iframeSrc, {
                      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' },
                      redirect: 'follow',
                      signal: AbortSignal.timeout(6000)
                    });
                    const probeHtml = await probe.text();
                    const challengeDetected = /cloudflare|captcha|just a moment|access denied/i.test(probeHtml);
                    const hasMediaUrl = /\.(?:mp4|m3u8|mpd)(?:[?#]|$)/i.test(probeHtml);
                    diag('dmdamedia_hoster_probe', {
                      requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name,
                      status: probe.status, ok: probe.ok, challengeDetected, hasMediaUrl,
                      finalUrl: probe.url, htmlLength: probeHtml.length
                    });
                    if (challengeDetected && !hasMediaUrl) {
                      diag('dmdamedia_hoster_stream_discarded', {
                        requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name,
                        reason: 'vidara_challenge_without_media_url'
                      });
                      continue;
                    }
                  } catch (probeError) {
                    diag('dmdamedia_hoster_probe_error', {
                      requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name,
                      reason: probeError?.message || String(probeError)
                    });
                  }
                }
                streams.push({
                  ...hosterStream,
                  title: `${cleanItemTitle}\n🇭🇺 DMDAMedia (${hosterLabel}) • 720p • Szinkron`
                });
                diag('dmdamedia_hoster_stream', { requestedTitle: hu, foundTitle: cleanItemTitle, hoster: hosterStream.name, url: iframeSrc });
              }
            } else {
              diag('dmdamedia_unsupported_hoster', { requestedTitle: hu, foundTitle: cleanItemTitle, reason: 'Unsupported iframe host.', url: iframeSrc });
            }
          }
        } catch (e) {
          diag('videa_stream_discarded', { requestedTitle: hu, foundTitle: null, reason: e?.message || String(e) });
          diag('candidate_processing_error', { url: item.url, requestedTitle: hu, foundTitle: null, reason: e?.message || String(e), error: e?.stack || e?.message || String(e) });
          console.warn('[DMDAMedia] candidate processing error', item.url, e?.stack || e?.message || String(e));
        }
      }));

      if (streams.length > 0) break;
    } catch (e) { diag('query_error', { error: e?.message || String(e) }); }
  }

  diag('scrape_finished', { streamCount: streams.length });
  return streams;
}

module.exports = {
  scrapeDMDAMedia,
  formatDMDAMediaHosterStream,
  isSupportedDMDAMediaHosterUrl,
  isByseHosterUrl,
  extractByseStreams,
  extractDMDAMediaVideaCode,
  extractDMDAMediaIframeUrls,
  inspectDMDAMediaVideoTitle
};

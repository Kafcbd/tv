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
const { createByseFingerprint } = require('../utils/byse_fingerprint');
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
  if (!embedUrl || String(embedUrl).toLowerCase().includes('byse')) return null;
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

function selectByseKeyParts(version, keyParts) {
  const v = parseInt(version, 10);
  if (Number.isInteger(v) && v >= 1 && v <= 20) {
    const i1 = v, i2 = 31 - v, selected = [];
    if (i1 >= 1 && i1 <= keyParts.length) selected.push(keyParts[i1 - 1]);
    if (i2 >= 1 && i2 <= keyParts.length) selected.push(keyParts[i2 - 1]);
    if (selected.length) return selected;
  }
  return keyParts.filter(p => typeof p === 'string' && p.length > 0);
}

function decryptBysePlayback(playback) {
  if (!playback?.key_parts || !playback.iv || !playback.payload) return null;
  try {
    const parts = selectByseKeyParts(playback.version, playback.key_parts);
    const decode = value => Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const key = Buffer.concat(parts.map(decode));
    const iv = decode(playback.iv), payload = decode(playback.payload);
    if (key.length !== 32 || iv.length !== 12 || payload.length < 17) return null;
    const tag = payload.subarray(payload.length - 16), data = payload.subarray(0, payload.length - 16);
    const decipher = require('node:crypto').createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8'));
  } catch { return null; }
}

async function extractByseStreams(embedUrl, diagnostics = null, parentPageUrl = null, clientIp = null) {
  const diag = (event, details = {}) => {
    if (Array.isArray(diagnostics)) diagnostics.push({ event, ...details });
  };
  const blocked = (reason, details = {}) => ({ nativePlaybackBlocked: true, reason, ...details });
  const parseResponse = async response => {
    const body = await response.text();
    let json = null;
    try { json = body ? JSON.parse(body) : null; } catch {}
    return { ok: response.ok, status: response.status, body, json };
  };

  try {
    const raw = String(embedUrl || '').trim().replace(/&amp;/gi, '&');
    const parsed = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    const idMatch = parsed.pathname.match(/^\/(?:e|embed)\/([a-z0-9_-]+)/i);
    if (!/^byse[a-z0-9]*\.(?:com|to)$/i.test(parsed.hostname) || !idMatch) {
      diag('byse_invalid_embed_url', { url: raw });
      return blocked('invalid_embed_url');
    }
    const videoCode = idMatch[1], origin = parsed.origin;
    let parentOrigin = '';
    try { parentOrigin = parentPageUrl ? new URL(parentPageUrl).origin : ''; } catch {}
    const forwardedIp = String(clientIp || '').trim();
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      'Referer': raw, 'Accept': 'application/json', 'Origin': origin,
      ...(forwardedIp ? {
        'X-Forwarded-For': forwardedIp,
        'X-Real-IP': forwardedIp,
        'Client-IP': forwardedIp
      } : {}),
      ...(parentOrigin ? { 'X-Embed-Origin': parentOrigin } : {}),
      ...(parentPageUrl ? { 'X-Embed-Referer': parentPageUrl, 'X-Embed-Parent': parentPageUrl } : {})
    };
    const base = origin + '/api/videos/' + encodeURIComponent(videoCode) + '/embed/';
    const cookieJars = globalThis.__byseCookieJars || (globalThis.__byseCookieJars = new Map());
    const cookieJar = cookieJars.get(origin) || new Map();
    cookieJars.set(origin, cookieJar);
    const request = async (label, url, method = 'GET', body = undefined, extraHeaders = {}) => {
      const requestHeaders = { ...headers, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders };
      const requestCookies = new Map(cookieJar);
      for (const pair of String(requestHeaders.Cookie || '').split(';')) {
        const separator = pair.indexOf('=');
        if (separator > 0) requestCookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
      }
      delete requestHeaders.Cookie;

      // Byse's access API intermittently rejects the default fetch TLS fingerprint.
      // Try the same TLS transport already used successfully for DMDAMedia pages first.
      if (globalThis.__byseDisableTlsTransport !== true) try {
        const tlsResponse = await netmoziFetchWithRedirects(url, {
          method,
          headers: requestHeaders,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          referer: requestHeaders.Referer || raw,
          clientIp
        }, requestCookies, 2);
        for (const [name, value] of requestCookies.entries()) cookieJar.set(name, value);
        const tlsBody = String(tlsResponse?.body || '');
        let tlsJson = null;
        try { tlsJson = tlsBody ? JSON.parse(tlsBody) : null; } catch {}
        const tlsResult = {
          ok: Number(tlsResponse?.statusCode) >= 200 && Number(tlsResponse?.statusCode) < 300,
          status: Number(tlsResponse?.statusCode) || 0,
          body: tlsBody,
          json: tlsJson
        };
        diag('byse_tls_response', { step: label, status: tlsResult.status, ok: tlsResult.ok });
        if (tlsResult.ok && tlsResult.json) {
          diag('byse_http_response', { step: label, transport: 'tls', status: tlsResult.status, ok: true });
          return tlsResult;
        }
        diag('byse_tls_fallback', { step: label, status: tlsResult.status });
      } catch (error) {
        diag('byse_tls_error', { step: label, error: error?.message || String(error) });
      }

      // Standard fetch fallback preserves the previous resolver path.
      const fetchHeaders = { ...requestHeaders };
      if (requestCookies.size) {
        fetchHeaders.Cookie = [...requestCookies.entries()].map(([name, value]) => name + '=' + value).join('; ');
      }
      const response = await fetch(url, {
        method,
        headers: fetchHeaders,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'follow',
        credentials: 'include',
        signal: AbortSignal.timeout(9000)
      });
      const setCookies = typeof response.headers?.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers?.get?.('set-cookie')].filter(Boolean);
      for (const cookie of setCookies) {
        const pair = String(cookie).split(';', 1)[0];
        const separator = pair.indexOf('=');
        if (separator > 0) cookieJar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
      }
      const result = await parseResponse(response);
      diag('byse_http_response', { step: label, transport: 'fetch', status: result.status, ok: result.ok,
        responseBody: result.ok ? undefined : result.body });
      return result;
    };
    diag('byse_details_start', { videoCode });
    const detailsResult = await request('details', base + 'details');
    const settingsResult = await request('settings', base + 'settings');
    if (!detailsResult.ok || !detailsResult.json || !settingsResult.ok || !settingsResult.json) {
      diag('byse_metadata_failed', { videoCode, detailsStatus: detailsResult.status, settingsStatus: settingsResult.status });
      return blocked('metadata_unavailable', { videoCode });
    }
    const details = detailsResult.json, settings = settingsResult.json;
    const videoTitle = details.title || 'Byse video';
    const duration = Number(details.duration_seconds || details.duration) || 0;
    let captchaToken = null;
    let fingerprint = null;

    try {
      fingerprint = await createByseFingerprint(origin, request, diag, headers['User-Agent']);
      diag('byse_fingerprint_attested', { videoCode, viewerId: fingerprint.viewerId, confidence: fingerprint.confidence });
    } catch (error) {
      diag('byse_fingerprint_failed', { videoCode, error: error?.message || String(error) });
      return blocked('fingerprint_attestation_failed', { videoCode, reasonDetail: error?.message || String(error) });
    }

    if (settings.captcha_required === true) {
      diag('byse_pow_start', { videoCode, difficulty: settings.pow_difficulty || null });
      let captchaResult = await request('captcha', base + 'captcha', 'POST', {});
      if (!captchaResult.ok && captchaResult.status === 400) {
        diag('byse_captcha_retry_with_fingerprint', { videoCode, responseBody: captchaResult.body });
        captchaResult = await request('captcha_with_fingerprint', base + 'captcha', 'POST', { fingerprint });
      }
      if (!captchaResult.ok || !captchaResult.json) {
        diag('byse_captcha_rejected', { videoCode, status: captchaResult.status, responseBody: captchaResult.body });
        return blocked('captcha_request_rejected', { videoCode, httpStatus: captchaResult.status, responseBody: captchaResult.body });
      }
      const challenge = captchaResult.json;
      if (!challenge.pow_nonce || !Number.isFinite(Number(challenge.pow_difficulty)) || !challenge.pow_token) {
        diag('byse_captcha_challenge_invalid', { videoCode, challengeFields: Object.keys(challenge) });
        return blocked('captcha_challenge_invalid', { videoCode });
      }
      const { solvePow } = require('../utils/byse_pow');
      const solution = await solvePow(String(challenge.pow_nonce), Number(challenge.pow_difficulty), 25000);
      if (solution === null) {
        diag('byse_pow_timeout', { videoCode, difficulty: challenge.pow_difficulty });
        return blocked('pow_timeout', { videoCode });
      }
      diag('byse_pow_solved', { videoCode, difficulty: challenge.pow_difficulty });
      const verifyResult = await request('captcha_verify', base + 'captcha/verify', 'POST', {
        pow_token: challenge.pow_token, solution
      });
      if (!verifyResult.ok || !verifyResult.json) {
        diag('byse_verify_rejected', { videoCode, status: verifyResult.status, responseBody: verifyResult.body });
        return blocked('captcha_verify_rejected', { videoCode, httpStatus: verifyResult.status, responseBody: verifyResult.body });
      }
      captchaToken = verifyResult.json.token || verifyResult.json.captcha_token ||
        verifyResult.json.data?.token || verifyResult.json.data?.captcha_token || null;
      if (!captchaToken) {
        diag('byse_verify_token_missing', { videoCode, responseFields: Object.keys(verifyResult.json) });
        return blocked('captcha_verify_token_missing', { videoCode });
      }
      diag('byse_verify_ok', { videoCode });
    }

    const playbackFingerprint = {
      token: fingerprint.token,
      viewer_id: fingerprint.viewerId,
      device_id: fingerprint.deviceId,
      confidence: fingerprint.confidence
    };
    const playbackResult = await request('playback', base + 'playback', 'POST', { fingerprint: playbackFingerprint },
      captchaToken ? { 'X-Captcha-Token': captchaToken } : {});
    if (!playbackResult.ok || !playbackResult.json) {
      diag('byse_playback_rejected', { videoCode, status: playbackResult.status, responseBody: playbackResult.body });
      return blocked('playback_rejected', { videoCode, httpStatus: playbackResult.status, responseBody: playbackResult.body });
    }
    diag('byse_playback_ok', { videoCode });
    const decoded = decryptBysePlayback(playbackResult.json.playback || playbackResult.json);
    if (!decoded) {
      diag('byse_decrypt_failed', { videoCode });
      return blocked('playback_decryption_failed', { videoCode });
    }
    diag('byse_decrypt_ok', { videoCode });

    const rawSources = Array.isArray(decoded.sources) ? decoded.sources : [];
    const tracks = Array.isArray(decoded.tracks) ? decoded.tracks : [];
    const huTracks = tracks.filter(track => {
      const language = String(track.language || track.lang || track.srclang || '').toLowerCase();
      return /^(?:hu|hun|mag|magyar)(?:[-_].*)?$/.test(language) ||
        /magyar|hungarian/i.test(String(track.label || track.name || ''));
    }).map(track => ({ ...track, language: 'hu', label: track.label || track.name || 'Magyar' }));
    const sources = rawSources.filter(source => typeof source?.url === 'string' && /^https?:\/\//i.test(source.url))
      .map(source => {
        const providerHeaders = source.headers && typeof source.headers === 'object'
          ? Object.fromEntries(Object.entries(source.headers).filter(([name, value]) =>
              /^(referer|origin|user-agent)$/i.test(name) && typeof value === 'string' && value.length <= 2048
            ))
          : {};
        // The embed URL is the authoritative Referer; provider playback metadata may only supplement it.
        const proxyHeaders = { ...providerHeaders, ...headers };
        const mime = String(source.mime_type || source.type || '').toLowerCase(), url = source.url;
        const type = /mpegurl|m3u8/i.test(mime + ' ' + url) ? 'm3u8' :
          /dash|mpd/i.test(mime + ' ' + url) ? 'mpd' : /mp4/i.test(mime + ' ' + url) ? 'mp4' : (mime || 'm3u8');
        return {
          name: '[HU] DMDAMedia (Byse) ' + (source.quality || source.height || 'Auto'),
          title: videoTitle, url, type,
          quality: source.quality || (Number(source.height) ? Number(source.height) + 'p' : 'Auto'),
          height: Number(source.height) || 0, source: 'dmdamedia', audioTracks: huTracks,
          behaviorHints: { bingeGroup: 'hu-dmdamedia-byse', proxyHeaders },
          headers: proxyHeaders, videoTitle, duration
        };
      });
    diag('byse_sources_found', { videoCode, sourceCount: sources.length,
      qualities: sources.map(source => source.quality), hungarianTrackCount: huTracks.length });
    if (!sources.length) return blocked('no_media_sources', { videoCode });
    return { videoTitle, duration, sources, tracks: huTracks, videoCode };
  } catch (error) {
    diag('byse_resolver_error', { error: error?.message || String(error) });
    return blocked('resolver_error', { error: error?.message || String(error) });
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

      if (scored.length === 0) { diag('no_slug_candidate', { query: q, candidateCount: links.length, isSeries }); console.warn('[DMDAMedia] no slug candidate', { q, candidateCount: links.length, isSeries }); continue; }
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
          const sourceContext = createSourcePageContext({
            sourceId: 'dmdamedia', url: targetUrl, title: cleanItemTitle, meta,
            pageLoaded: true, titleMatched: Boolean(candidateTitleMatched),
            season: meta.season, episode: meta.episode,
            seasonMatched: episodeRouteVerified, episodeMatched: episodeRouteVerified,
            yearMatched: Boolean(pageCheck?.match)
          });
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
            } else if (/videa\.hu|videakid\.hu|indavideo\.hu|ok\.ru|rpm(?:share|stream|vid)/i.test(iframeSrc) || isSupportedDMDAMediaHosterUrl(iframeSrc)) {
              if (isByseHosterUrl(iframeSrc)) {
                const byseData = await extractByseStreams(iframeSrc, diagnostics, targetUrl, clientIp);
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
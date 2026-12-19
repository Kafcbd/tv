const { cfRequest } = require('../utils/http');
const { extractVideaStreams } = require('../utils/videa_indavideo');
const { createSourcePageContext } = require('../matching/source-page');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');

const BASE_URL = 'https://sorozat.cc';
const SEARCH_URL = BASE_URL + '/';
const LIVEWIRE_URL = BASE_URL + '/livewire/update';
const CACHE_TTL_MS = 30 * 60 * 1000;
const searchCache = new Map();
let lastSorozatCcDebug = null;
let lastVidaraDebug = null;

function getLastSorozatCcDebug() { return lastSorozatCcDebug; }
function logSorozat(stage, details = {}) { try { console.log('[Sorozat.cc]', JSON.stringify({ stage, ...details })); } catch {} }
function safeSourceUrl(value) {
  try {
    const url = new URL(String(value || ''));
    const query = [...url.searchParams.keys()].map(key => key + '=[redacted]').join('&');
    return url.origin + url.pathname + (query ? '?' + query : '');
  } catch { return ''; }
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&amp;amp;/gi, '&')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHtml(value) {
  return decodeEntities(String(value || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeSnapshotAttribute(value) {
  return decodeEntities(value).replace(/&#x2F;/gi, '/');
}

function getSnapshots(html) {
  const snapshots = [];
  for (const match of String(html || '').matchAll(/wire:snapshot="([^"]+)"/g)) {
    try {
      const raw = decodeSnapshotAttribute(match[1]);
      const parsed = JSON.parse(raw);
      snapshots.push({ raw, parsed });
    } catch {}
  }
  return snapshots;
}

async function openLivewirePage(url, componentName) {
  const startedAt = Date.now();
  let host = ''; try { host = new URL(url).hostname; } catch {}
  const page = await cfRequest(url, { timeoutMs: 10000 });
  if (!page || page.status !== 200 || !page.text) { logSorozat('livewire_page_failed', { host, componentName, status: page?.status || 0, elapsedMs: Date.now()-startedAt }); return null; }
  const csrf = page.text.match(/<meta name="csrf-token" content="([^"]+)"/i)?.[1];
  const cookie = page.headers?.['set-cookie'] || '';
  if (!csrf) { logSorozat('livewire_csrf_missing', { host, componentName, bodyLength: page.text.length }); return null; }
  const snapshots = getSnapshots(page.text);
  const component = snapshots.find(item => item.parsed?.memo?.name === componentName);
  if (!component) { logSorozat('livewire_component_missing', { host, componentName, snapshotCount: snapshots.length, bodyLength: page.text.length }); return null; }
  logSorozat('livewire_page_ok', { host, componentName, bodyLength: page.text.length, elapsedMs: Date.now()-startedAt });

  return {
    url,
    csrf,
    cookie,
    snapshot: component.raw,
    html: page.text
  };
}

async function callLivewire(session, updates = {}, calls = []) {
  if (!session?.snapshot || !session.csrf) return null;

  const body = JSON.stringify({
    _token: session.csrf,
    components: [{
      snapshot: session.snapshot,
      updates,
      calls
    }]
  });

  const response = await cfRequest(LIVEWIRE_URL, {
    method: 'POST',
    body,
    timeoutMs: 12000,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Livewire': 'true',
      'X-CSRF-TOKEN': session.csrf,
      Cookie: session.cookie,
      Origin: BASE_URL,
      Referer: session.url
    }
  });

  const startedAt = Date.now();
  if (!response || response.status !== 200 || !response.text) { logSorozat('livewire_update_failed', { status: response?.status || 0 }); return null; }
  try {
    const payload = JSON.parse(response.text);
    const component = payload.components?.[0];
    if (!component) { logSorozat('livewire_update_empty', { bodyLength: response.text.length }); return null; }
    const snapshot = JSON.parse(component.snapshot);
    session.snapshot = component.snapshot;
    const html = component.effects?.html || '';
    logSorozat('livewire_update_ok', { htmlLength: html.length, dataKeys: Object.keys(snapshot.data || {}), elapsedMs: Date.now()-startedAt });
    return { data: snapshot.data || {}, html, component };
  } catch (error) { logSorozat('livewire_update_parse_error', { message: String(error?.message || error), bodyLength: response.text.length }); return null; }
}

function extractSearchResults(html, expectedType) {
  const results = [];
  const seen = new Set();
  const pattern = /<a\b[^>]*href="(\/(?:film|sorozat)\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;

  for (const match of String(html || '').matchAll(pattern)) {
    const path = decodeEntities(match[1]);
    const type = path.startsWith('/sorozat/') ? 'series' : 'movie';
    if (type !== expectedType || seen.has(path)) continue;

    const text = stripHtml(match[2]);
    if (!text) continue;
    seen.add(path);
    results.push({ path, text, normalized: normalizeTitle(text) });
  }
  return results;
}

function isExactTitleResult(result, candidate, year) {
  const target = normalizeTitle(candidate);
  if (!target || !result?.normalized) return false;

  const startsWithTitle = result.normalized === target || result.normalized.startsWith(target + ' ');
  if (!startsWithTitle) return false;

  const resultYears = [...result.text.matchAll(/\b(19\d{2}|20\d{2})\b/g)];
  const resultYear = resultYears[resultYears.length - 1]?.[1];
  const expectedYear = String(year || '').match(/\b(?:19|20)\d{2}\b/)?.[0] || '';
  if (expectedYear && resultYear && expectedYear !== resultYear) return false;
  return true;
}

async function findTitlePath(meta) {
  const type = meta.type === 'series' ? 'series' : 'movie';
  const titles = [...new Set([
    meta.hungarianTitle,
    meta.englishTitle,
    ...(Array.isArray(meta.searchTitles) ? meta.searchTitles : [])
  ].filter(Boolean).map(value => String(value).trim()).filter(Boolean))];

  const cacheKey = type + ':' + titles.map(normalizeTitle).join('|') + ':' + String(meta.year || '');
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.path;

  logSorozat('search_start', { type, titles: titles.slice(0,4), year: meta.year || null });
  const session = await openLivewirePage(SEARCH_URL, 'search');
  if (!session) { logSorozat('search_session_unavailable', { type }); return null; }
  for (const title of titles.slice(0, 4)) {
    const result = await callLivewire(session, { searchkeyword: title }, []);
    if (!result?.html) { logSorozat('search_query_empty', { title }); continue; }
    const candidates = extractSearchResults(result.html, type);
    const matched = candidates.find(item => isExactTitleResult(item, title, meta.year));
    logSorozat('search_results', { title, candidateCount: candidates.length, candidates: candidates.slice(0,8).map(x=>({path:x.path,title:x.text.slice(0,90)})), matched: matched?.path || null });
    if (matched) {
      searchCache.set(cacheKey, { path: matched.path, title: matched.text, ts: Date.now() });
      if (searchCache.size > 200) searchCache.delete(searchCache.keys().next().value);
      return matched.path;
    }
  }

  logSorozat('search_no_match', { type, titles: titles.slice(0,4), year: meta.year || null });
  return null;
}

function qualityInfo(rawQuality) {
  const q = String(rawQuality || '').toUpperCase();
  if (q.includes('FULL HD') || q.includes('1080')) return { quality: '1080p', height: 1080 };
  if (q.includes('HD') || q.includes('720')) return { quality: '720p', height: 720 };
  if (q.includes('DVD') || q.includes('SD') || q.includes('480')) return { quality: '480p', height: 480 };
  return { quality: '480p', height: 480 };
}

function isHungarianDub(language) {
  const value = normalizeTitle(language);
  if (!value || /felirat|feliratos|subtitle/.test(value)) return false;
  return value.includes('magyar szinkron') || value === 'szinkron magyar';
}

function collectLinkRecords(value, output = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectLinkRecords(item, output);
  } else if (value && typeof value === 'object') {
    if (typeof value.link === 'string' && /^https?:\/\//i.test(value.link)) {
      output.push(value);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'link') collectLinkRecords(child, output);
    }
  }
  return output;
}

function extractMovieRows(html) {
  const records = [];
  for (const match of String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = match[1];
    const href = row.match(/href="(https?:\/\/[^"]+)"/i)?.[1];
    if (!href) continue;

    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => stripHtml(cell[1]));
    const language = cells[cells.length - 1] || '';
    if (!isHungarianDub(language)) continue;

    records.push({
      link: decodeEntities(href),
      storage: cells[2] || '',
      quality: cells[3] || '',
      language
    });
  }
  return records;
}

function decodeHlsUrl(value) {
  return decodeEntities(String(value || ''))
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .trim();
}

async function resolveJwPlayerPage(url) {
  const debug = { host: '', stage: 'request' };
  try { debug.host = new URL(url).hostname.toLowerCase(); } catch {}
  if (!globalThis.__sorozatResolverDebug) globalThis.__sorozatResolverDebug = [];
  globalThis.__sorozatResolverDebug.push(debug);

  const page = await cfRequest(url, {
    timeoutMs: 9000,
    headers: { Referer: BASE_URL + '/' }
  });
  if (!page) { debug.reason = 'request_failed_or_timeout'; return null; }
  debug.status = page.status;
  debug.finalHost = (() => { try { return new URL(page.finalUrl || url).hostname.toLowerCase(); } catch { return ''; } })();
  debug.bodyLength = String(page.text || '').length;
  debug.pageSignals = (() => {
    const html = String(page.text || '');
    const scriptMatches = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)];
    return {
      hlsOccurrences: (html.match(/\.m3u8/gi) || []).length,
      fileFieldOccurrences: (html.match(/\bfile\s*:/gi) || []).length,
      jwplayerOccurrences: (html.match(/jwplayer/gi) || []).length,
      fetchOccurrences: (html.match(/\bfetch\s*\(/gi) || []).length,
      fetchTargetPath: (() => {
        const match = html.match(/\bfetch\s*\(\s*(['"\x60])([^'"\x60]+)\1/i);
        return match?.[2] ? match[2].split('?')[0].slice(0, 180) : '';
      })(),
      heartbeatTokenArgument: (() => {
        const marker = html.indexOf('SR_LIVE_VIEWERS_V1');
        if (marker < 0) return '';
        const tail = html.slice(marker, marker + 12000);
        const match = tail.match(/\}\s*\)\s*\(\s*player\s*,\s*([^)]+)\)/i);
        if (!match) return 'invocation_not_found';
        return match[1]
          .replace(/(['"])[^'"]*\1/g, "'[redacted]'")
          .replace(/\s+/g, ' ')
          .slice(0, 240);
      })(),
      fetchContext: (() => {
        const index = html.search(/\bfetch\s*\(/i);
        if (index < 0) return '';
        return html.slice(Math.max(0, index - 1800), Math.min(html.length, index + 900))
          .replace(/https?:\/\/[^\s"'<>]+/gi, '[url]')
          .replace(/\btoken\s*=\s*(['"])[^'"]*\1/gi, "token='[redacted]'")
          .replace(/([?&](?:token|auth|sig|signature|key|expires?|t|s)=)[^&"'\s]+/gi, '$1[redacted]')
          .replace(/\s+/g, ' ')
          .slice(0, 2600);
      })(),
      xhrOccurrences: (html.match(/XMLHttpRequest/gi) || []).length,
      tokenMarkers: ['token', 'auth', 'signature', 'cookie'].filter(marker => html.toLowerCase().includes(marker)),
      scriptSources: scriptMatches.slice(0, 12).map(match => {
        try {
          const parsed = new URL(decodeEntities(match[1]), page.finalUrl || url);
          return { host: parsed.hostname, path: parsed.pathname };
        } catch { return null; }
      }).filter(Boolean)
    };
  })();
  debug.redirectTrace = Array.isArray(page.redirectTrace) ? page.redirectTrace : [];
  debug.finalCookieNames = Array.isArray(page.setCookieNames) ? page.setCookieNames : [];
  if (page.status !== 200 || !page.text) { debug.reason = 'http_not_200_or_empty'; return null; }

  const match = page.text.match(/file\s*:\s*\\?["'](https?:[\\/]+[^"'\s]+\.m3u8[^"'\s]*)/i);
  if (!match) { debug.reason = 'm3u8_pattern_not_found'; return null; }

  const hlsUrl = decodeHlsUrl(match[1]);
  if (!/^https?:\/\//i.test(hlsUrl)) { debug.reason = 'invalid_hls_url'; return null; }

  debug.stage = 'resolved';
  const label = page.text.slice(match.index).match(/label\s*:\s*["']([^"']+)["']/i)?.[1] || '';
  const pageUrl = page.finalUrl || url;
  let requestHeaders = {
    Referer: pageUrl,
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36'
  };
  try { requestHeaders.Origin = new URL(pageUrl).origin; } catch {}
  if (page.headers?.['set-cookie']) requestHeaders.Cookie = page.headers['set-cookie'];
  return { url: hlsUrl, quality: label, requestHeaders };
}

async function resolveVidaraPage(url) {
  const debug = { inputHost: '', stage: 'start' };
  try { debug.inputHost = new URL(url).hostname.toLowerCase(); } catch {}
  const fail = (reason) => {
    debug.reason = reason;
    lastVidaraDebug = debug;
    return null;
  };

  const page = await cfRequest(url, {
    timeoutMs: 9000,
    headers: { Referer: BASE_URL + '/' }
  });
  if (!page) return fail('source_request_failed');
  debug.sourceStatus = page.status;
  try {
    debug.sourceFinalHost = new URL(page.finalUrl || url).hostname.toLowerCase();
    debug.sourceFinalPath = new URL(page.finalUrl || url).pathname;
  } catch {}
  if (page.status !== 200 || !page.text) return fail('source_http_not_200');

  let iframe = '';
  const iframeMatch = page.text.match(/<iframe\b[^>]+src=["']([^"']+)["']/i);
  if (iframeMatch) {
    try { iframe = new URL(decodeEntities(iframeMatch[1]), page.finalUrl || url).href; } catch {}
  }
  // Some Sorozat.cc entries redirect straight to the Vidara embed instead of
  // returning an intermediate page containing an iframe.
  if (!iframe && /(^|\.)vidara\.(to|so)$|(^|\.)vidvara\.fit$|(^|\.)vidaraa\.cc$/i.test(debug.sourceFinalHost || '')) {
    iframe = page.finalUrl || url;
  }
  if (!iframe) return fail('no_vidara_iframe_or_direct_embed');

  let iframePage = page;
  if (iframe !== (page.finalUrl || url)) {
    iframePage = await cfRequest(iframe, {
      timeoutMs: 9000,
      headers: { Referer: page.finalUrl || url }
    });
  }
  if (!iframePage) return fail('embed_request_failed');
  debug.embedStatus = iframePage.status;
  try {
    const embedUrl = new URL(iframePage.finalUrl || iframe);
    debug.embedHost = embedUrl.hostname.toLowerCase();
    debug.embedPath = embedUrl.pathname;
    const pathMatch = embedUrl.pathname.match(/\/[ev]\/([a-zA-Z0-9]+)/i);
    const filecode = pathMatch?.[1] || embedUrl.pathname.split('/').filter(Boolean).pop();
    if (!filecode || iframePage.status !== 200 || !iframePage.text) return fail('embed_page_invalid_or_filecode_missing');
    debug.filecodeLength = filecode.length;

    const mirrorOriginMatch = iframePage.text.match(/MIRROR_ORIGIN\s*=\s*["']([^"']+)["']/i);
    let streamOrigin = embedUrl.origin;
    if (mirrorOriginMatch?.[1]) {
      try {
        const candidate = new URL(mirrorOriginMatch[1], embedUrl.origin);
        if (candidate.protocol === 'https:' || candidate.protocol === 'http:') {
          streamOrigin = candidate.origin;
          debug.mirrorOriginFound = true;
        }
      } catch {}
    }
    debug.streamOrigin = streamOrigin;

    const requestHeaders = {
      Referer: iframePage.finalUrl || iframe,
      Origin: streamOrigin,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36'
    };
    if (iframePage.headers?.['set-cookie']) requestHeaders.Cookie = iframePage.headers['set-cookie'];

    const apiUrl = new URL('/api/stream', streamOrigin).href;
    const response = await cfRequest(apiUrl, {
      method: 'POST',
      body: JSON.stringify({ filecode, device: 'web' }),
      timeoutMs: 9000,
      headers: {
        ...requestHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      }
    });
    if (!response) return fail('stream_api_request_failed');
    debug.apiStatus = response.status;
    debug.apiContentType = response.headers?.['content-type'] || '';
    debug.apiBodyPreview = String(response.text || '').slice(0, 500).replace(/https?:\/\/[^\s"'<>]+/g, '[url]');
    if (response.status !== 200) return fail('stream_api_http_not_200');

    let data;
    try { data = JSON.parse(response.text); } catch { return fail('stream_api_invalid_json'); }
    debug.apiKeys = Object.keys(data || {});
    debug.apiMessage = String(data?.msg || data?.message || '');
    const hlsUrl = String(data.streaming_url || data.url || data.result?.streaming_url || '');
    if (!hlsUrl) return fail('streaming_url_missing');
    // Do not publish a stream URL explicitly bound to the server's egress IP.
    if (/-\d{1,3}(?:\.\d{1,3}){3}-/.test(hlsUrl)) return fail('ip_bound_stream_url_not_supported');
    if (!/^https?:\/\//i.test(hlsUrl)) return fail('streaming_url_not_http');
    debug.resolvedHost = (() => { try { return new URL(hlsUrl).hostname; } catch { return ''; } })();
    lastVidaraDebug = debug;
    return {
      url: hlsUrl,
      requestHeaders: {
        ...requestHeaders,
        Referer: streamOrigin + '/'
      }
    };
  } catch {
    return fail('embed_url_or_api_processing_error');
  }
}

const SOROZATCC_RESOLVER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

function decodeVoePayload(encoded) {
  let value = String(encoded || '').replace(/[a-z]/gi, ch => {
    const code = ch.charCodeAt(0);
    return String.fromCharCode(code + (code >= 65 && code <= 90
      ? (code <= 77 ? 13 : -13)
      : (code <= 109 ? 13 : -13)));
  });
  for (const separator of ['@$', '^^', '~@', '%?', '*~', '!!', '#&']) {
    value = value.split(separator).join('_');
  }
  value = value.split('_').join('');
  const first = Buffer.from(value, 'base64').toString('latin1');
  let shifted = '';
  for (let i = 0; i < first.length; i++) shifted += String.fromCharCode(first.charCodeAt(i) - 3);
  const decoded = Buffer.from(shifted.split('').reverse().join(''), 'base64').toString('utf8');
  return JSON.parse(decoded);
}

function isVoeCdnUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password &&
      (host === 'cloudwindow-route.com' || host.endsWith('.cloudwindow-route.com')) &&
      url.pathname.startsWith('/engine/hls2/') && ['t', 's', 'e', 'i'].every(key => url.searchParams.has(key));
  } catch { return false; }
}

function isDoodCdnUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password &&
      (host === 'cloudatacdn.com' || host.endsWith('.cloudatacdn.com')) &&
      /[A-Za-z0-9]{10}$/.test(url.pathname) &&
      /^[A-Za-z0-9_-]{8,100}$/.test(url.searchParams.get('token') || '') &&
      /^\d{13}$/.test(url.searchParams.get('expiry') || '');
  } catch { return false; }
}

function buildSorozatCcProxyUrl(hostUrl, target, kind) {
  const base = String(hostUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) return '';
  const params = new URLSearchParams({ url: target, kind });
  return base + '/proxy/sorozatcc?' + params.toString();
}

async function isPublicResolverHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host || net.isIP(host)) return false;
  try {
    const rows = await dns.lookup(host, { all: true, verbatim: true });
    return rows.length > 0 && rows.every(({ address }) => {
      if (net.isIP(address) === 4) {
        const [a,b] = address.split('.').map(Number);
        return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
          (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
          (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127));
      }
      const ip = address.toLowerCase();
      return net.isIP(address) === 6 && ip !== '::' && ip !== '::1' &&
        !/^f[cd]/.test(ip) && !/^fe[89ab]/.test(ip) && !ip.startsWith('ff') &&
        !ip.startsWith('2001:db8:');
    });
  } catch { return false; }
}

async function fetchVoeWithValidatedRedirects(url, options = {}) {
  let current = new URL(url);
  const redirectTrace = [];
  let referer = options.headers?.Referer || BASE_URL + '/';
  for (let hop = 0; hop <= 4; hop++) {
    if (current.protocol !== 'https:' || current.username || current.password ||
        (current.port && current.port !== '443') || !(await isPublicResolverHost(current.hostname))) {
      return null;
    }
    let response;
    try {
      response = await fetch(current.href, {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'hu-HU,hu;q=0.9,en-US;q=0.8,en;q=0.7',
          'User-Agent': SOROZATCC_RESOLVER_UA,
          Referer: referer,
          ...options.headers
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeoutMs || 10000)
      });
    } catch { return null; }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location || hop === 4) return null;
      let next;
      try { next = new URL(location, current); } catch { return null; }
      redirectTrace.push({
        status: response.status,
        fromHost: current.hostname.toLowerCase(),
        toHost: next.hostname.toLowerCase()
      });
      referer = current.href;
      current = next;
      continue;
    }

    let text = '';
    try { text = await response.text(); } catch { return null; }
    return {
      status: response.status,
      text,
      finalUrl: current.href,
      headers: Object.fromEntries(response.headers.entries()),
      redirectTrace
    };
  }
  return null;
}

function extractDoodPassPath(html) {
  const normalized = decodeEntities(String(html || ''))
    .replace(/\\u002f/gi, '/')
    .replace(/\\x2f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/\\u003d/gi, '=')
    .replace(/\\x3d/gi, '=');
  const match = normalized.match(/(?:https?:\/\/playmogo\.com)?(\/pass_md5\/([A-Za-z0-9_-]{8,160})\/([A-Za-z0-9_-]{8,160}))/i);
  if (!match) return null;
  return { path: match[1], hash: match[2], token: match[3] };
}

async function resolveVoePage(url) {
  const startedAt = Date.now();
  let stage = 'validate';
  const fail = (reason, extra = {}) => {
    logSorozat('resolver_failed', { host: 'voe.sx', sourceUrl: safeSourceUrl(url), stage, reason, ...extra, elapsedMs: Date.now() - startedAt });
    return null;
  };
  try {
    const source = new URL(url);
    if (source.protocol !== 'https:' || source.username || source.password ||
        !(source.hostname === 'voe.sx' || source.hostname.endsWith('.voe.sx'))) {
      return fail('invalid_source_url', { protocol: source.protocol, sourceHost: source.hostname });
    }

    stage = 'voe_landing';
    let first = await cfRequest(url, {
      timeoutMs: 9000,
      headers: { Referer: BASE_URL + '/', 'User-Agent': SOROZATCC_RESOLVER_UA }
    });
    // VOE intermittently rejects the custom TLS client used by cfRequest from Vercel.
    // Retry once with Node's native fetch and validate every HTTPS redirect target.
    if (!first || first.status === 403 || first.status === 429) {
      const fallback = await fetchVoeWithValidatedRedirects(url, {
        timeoutMs: 10000,
        headers: { Referer: BASE_URL + '/', 'User-Agent': SOROZATCC_RESOLVER_UA }
      });
      if (fallback && (fallback.status === 200 || !first || fallback.status !== first.status)) first = fallback;
      logSorozat('voe_native_fetch_fallback', {
        sourceUrl: safeSourceUrl(url),
        status: fallback?.status || 0,
        finalHost: (() => { try { return new URL(fallback?.finalUrl || '').hostname; } catch { return ''; } })(),
        bodyLength: String(fallback?.text || '').length
      });
    }
    if (!first) return fail('landing_request_failed');
    const firstFinal = (() => { try { return new URL(first.finalUrl || url); } catch { return null; } })();
    const firstMeta = {
      status: first.status,
      finalHost: firstFinal?.hostname || '',
      bodyLength: String(first.text || '').length,
      redirects: (first.redirectTrace || []).map(item => ({ status: item.status, fromHost: item.fromHost, toHost: item.toHost }))
    };
    if (first.status !== 200 || !first.text) return fail('landing_http_not_200_or_empty', firstMeta);

    const redirectMatch =
      first.text.match(/(?:window|document)?\.?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i) ||
      first.text.match(/(?:window\.)?location\.(?:replace|assign)\s*\(\s*['"]([^'"]+)['"]/i);
    let secondUrl = null;
    if (redirectMatch?.[1]) {
      try { secondUrl = new URL(decodeEntities(redirectMatch[1]), first.finalUrl || url); }
      catch { return fail('invalid_javascript_redirect_target', firstMeta); }
    } else if (firstFinal && firstFinal.hostname.toLowerCase() !== source.hostname.toLowerCase()) {
      // Some VOE edges perform an HTTP redirect before serving the JSON payload.
      secondUrl = firstFinal;
    } else {
      return fail('redirect_target_not_found', firstMeta);
    }

    stage = 'voe_redirect_validation';
    if (secondUrl.protocol !== 'https:' || secondUrl.username || secondUrl.password ||
        (secondUrl.port && secondUrl.port !== '443')) {
      return fail('redirect_target_rejected', { targetProtocol: secondUrl.protocol, targetHost: secondUrl.hostname });
    }
    if (!(await isPublicResolverHost(secondUrl.hostname))) {
      return fail('redirect_host_not_public_or_dns_failed', { targetHost: secondUrl.hostname });
    }

    stage = 'voe_payload_page';
    const second = await cfRequest(secondUrl.href, {
      timeoutMs: 10000,
      headers: { Referer: first.finalUrl || url, 'User-Agent': SOROZATCC_RESOLVER_UA }
    });
    if (!second) return fail('payload_request_failed', { targetHost: secondUrl.hostname });
    const secondFinalHost = (() => { try { return new URL(second.finalUrl || secondUrl.href).hostname; } catch { return ''; } })();
    if (second.status !== 200 || !second.text) {
      return fail('payload_http_not_200_or_empty', { status: second.status, finalHost: secondFinalHost, bodyLength: String(second.text || '').length });
    }

    const jsonMatch = second.text.match(/<script\b(?=[^>]*\btype=['"]application\/json['"])[^>]*>([\s\S]*?)<\/script>/i);
    if (!jsonMatch) return fail('application_json_script_missing', { finalHost: secondFinalHost, bodyLength: second.text.length });
    let payload;
    try { payload = JSON.parse(jsonMatch[1].trim()); }
    catch (error) { return fail('application_json_parse_failed', { message: String(error?.message || error) }); }
    if (!Array.isArray(payload) || typeof payload[0] !== 'string') {
      return fail('application_json_payload_shape_invalid', { payloadType: Array.isArray(payload) ? typeof payload[0] : typeof payload });
    }

    stage = 'voe_decode';
    let decoded;
    try { decoded = decodeVoePayload(payload[0]); }
    catch (error) { return fail('payload_decode_failed', { message: String(error?.message || error) }); }
    const hlsUrl = String(decoded?.source || '');
    if (!isVoeCdnUrl(hlsUrl)) {
      let cdnMeta = {};
      try {
        const parsed = new URL(hlsUrl);
        cdnMeta = { cdnHost: parsed.hostname, cdnPath: parsed.pathname, queryKeys: [...parsed.searchParams.keys()] };
      } catch { cdnMeta = { cdnUrlPresent: Boolean(hlsUrl) }; }
      return fail('invalid_cdn_url', cdnMeta);
    }
    logSorozat('resolver_ok', { host: 'voe.sx', kind: 'voe', cdnHost: new URL(hlsUrl).hostname, elapsedMs: Date.now() - startedAt });
    return { url: hlsUrl, proxyKind: 'voe', quality: '' };
  } catch (error) {
    return fail('unexpected_error', { message: String(error?.message || error) });
  }
}

async function resolveDoodPage(url) {
  const startedAt = Date.now();
  let stage = 'validate';
  let sourceHost = 'dood';
  const fail = (reason, extra = {}) => {
    logSorozat('resolver_failed', { host: sourceHost, sourceUrl: safeSourceUrl(url), stage, reason, ...extra, elapsedMs: Date.now() - startedAt });
    return null;
  };
  try {
    const source = new URL(url);
    sourceHost = source.hostname.toLowerCase();
    if (source.protocol !== 'https:' || source.username || source.password ||
        !['dood.pm', 'dood.to'].some(domain => source.hostname === domain || source.hostname.endsWith('.' + domain))) {
      return fail('invalid_source_url', { protocol: source.protocol, sourceHost });
    }

    stage = 'dood_landing';
    const landing = await cfRequest(url, {
      timeoutMs: 10000,
      headers: { Referer: BASE_URL + '/', 'User-Agent': SOROZATCC_RESOLVER_UA }
    });
    if (!landing) return fail('landing_request_failed');
    const landingUrl = (() => { try { return new URL(landing.finalUrl || url); } catch { return null; } })();
    const landingMeta = {
      status: landing.status,
      finalHost: landingUrl?.hostname || '',
      bodyLength: String(landing.text || '').length,
      redirects: (landing.redirectTrace || []).map(item => ({ status: item.status, fromHost: item.fromHost, toHost: item.toHost }))
    };
    if (landing.status !== 200 || !landing.text) return fail('landing_http_not_200_or_empty', landingMeta);
    const isPlaymogoHost = host => host === 'playmogo.com' || host === 'www.playmogo.com';
    if (!landingUrl || landingUrl.protocol !== 'https:' || !isPlaymogoHost(landingUrl.hostname.toLowerCase())) {
      return fail('landing_redirect_not_playmogo', landingMeta);
    }

    const iframeMatch = landing.text.match(/<iframe\b[^>]*\bsrc=['"]([^'"]*\/e\/[^'"]+)['"]/i);
    if (!iframeMatch) return fail('landing_iframe_missing', landingMeta);
    let iframeUrl;
    try { iframeUrl = new URL(decodeEntities(iframeMatch[1]), landingUrl); }
    catch { return fail('landing_iframe_url_invalid'); }
    if (iframeUrl.protocol !== 'https:' || !isPlaymogoHost(iframeUrl.hostname.toLowerCase())) {
      return fail('landing_iframe_host_rejected', { iframeHost: iframeUrl.hostname, protocol: iframeUrl.protocol });
    }

    const cookieParts = ['dref_url=' + source.origin + '/'];
    const landingCookie = landing.headers?.['set-cookie'];
    if (landingCookie) {
      for (const part of String(landingCookie).split(';')) {
        if (/^[A-Za-z0-9_]+=/.test(part.trim()) && !/^dref_url=/i.test(part.trim())) cookieParts.push(part.trim());
      }
    }

    stage = 'dood_embed';
    const embed = await cfRequest(iframeUrl.href, {
      timeoutMs: 10000,
      headers: {
        Referer: landingUrl.href,
        Cookie: cookieParts.join('; '),
        'User-Agent': SOROZATCC_RESOLVER_UA
      }
    });
    if (!embed) return fail('embed_request_failed', { iframeHost: iframeUrl.hostname });
    const finalEmbedUrl = (() => { try { return new URL(embed.finalUrl || iframeUrl.href); } catch { return null; } })();
    const embedMeta = {
      status: embed.status,
      finalHost: finalEmbedUrl?.hostname || '',
      bodyLength: String(embed.text || '').length,
      redirects: (embed.redirectTrace || []).map(item => ({ status: item.status, fromHost: item.fromHost, toHost: item.toHost }))
    };
    if (embed.status !== 200 || !embed.text) return fail('embed_http_not_200_or_empty', embedMeta);
    if (!finalEmbedUrl || finalEmbedUrl.protocol !== 'https:' || !isPlaymogoHost(finalEmbedUrl.hostname.toLowerCase())) {
      return fail('final_embed_host_rejected', embedMeta);
    }

    const passPath = extractDoodPassPath(embed.text);
    if (!passPath) {
      const plain = decodeEntities(embed.text).replace(/\\\//g, '/');
      const title = plain.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, ' ').trim().slice(0, 120) || '';
      return fail('pass_md5_path_missing', {
        status: embed.status,
        finalHost: finalEmbedUrl.hostname,
        bodyLength: embed.text.length,
        title,
        markers: ['pass_md5', 'makePlay', 'Video not found', 'video not found', 'captcha', 'cloudflare'].filter(marker => plain.toLowerCase().includes(marker.toLowerCase()))
      });
    }
    const token = passPath.token;
    if (!token || !/^[A-Za-z0-9_-]{8,100}$/.test(token)) return fail('pass_md5_token_invalid');

    stage = 'dood_pass_md5';
    const passUrl = new URL(passPath.path, 'https://playmogo.com');
    const pass = await cfRequest(passUrl.href, {
      timeoutMs: 9000,
      headers: {
        Referer: finalEmbedUrl.href,
        Cookie: cookieParts.join('; '),
        'User-Agent': SOROZATCC_RESOLVER_UA,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: '*/*'
      }
    });
    if (!pass) return fail('pass_md5_request_failed');
    const passFinalHost = (() => { try { return new URL(pass.finalUrl || passUrl.href).hostname.toLowerCase(); } catch { return ''; } })();
    if (pass.status !== 200 || !pass.text || !isPlaymogoHost(passFinalHost)) {
      return fail('pass_md5_http_or_host_invalid', { status: pass.status, finalHost: passFinalHost, bodyLength: String(pass.text || '').length });
    }

    const cdnBase = String(pass.text).trim();
    let cdnBaseUrl;
    try { cdnBaseUrl = new URL(cdnBase); }
    catch { return fail('pass_md5_response_not_url', { responseLength: cdnBase.length }); }
    const cdnHost = cdnBaseUrl.hostname.toLowerCase();
    if (cdnBaseUrl.protocol !== 'https:' || cdnBaseUrl.username || cdnBaseUrl.password ||
        (cdnBaseUrl.port && cdnBaseUrl.port !== '443') ||
        !(cdnHost === 'cloudatacdn.com' || cdnHost.endsWith('.cloudatacdn.com'))) {
      return fail('pass_md5_cdn_host_rejected', { cdnHost, protocol: cdnBaseUrl.protocol });
    }

    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let randomPath = '';
    const randomBytes = crypto.randomBytes(10);
    for (const byte of randomBytes) randomPath += alphabet[byte % alphabet.length];
    const expiry = String(Date.now());
    const mp4Url = cdnBase.href.replace(/\/?$/, '/') + randomPath + '?token=' + encodeURIComponent(token) + '&expiry=' + expiry;
    if (!isDoodCdnUrl(mp4Url)) return fail('generated_cdn_url_rejected', { cdnHost, pathValid: /[A-Za-z0-9]{10}$/.test(new URL(mp4Url).pathname) });
    logSorozat('resolver_ok', { host: sourceHost, kind: 'dood', cdnHost, elapsedMs: Date.now() - startedAt });
    return { url: mp4Url, proxyKind: 'dood', quality: '', requestHeaders: { Referer: 'https://playmogo.com/', 'User-Agent': SOROZATCC_RESOLVER_UA } };
  } catch (error) {
    return fail('unexpected_error', { message: String(error?.message || error) });
  }
}


function isVkPlayerUrl(value) {
  try {
    const url = new URL(String(value || ''));
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password &&
      (host === 'vk.com' || host.endsWith('.vk.com') ||
       host === 'vkvideo.ru' || host.endsWith('.vkvideo.ru')) &&
      /\/(?:video_ext\.php|video(?:\/|$))/i.test(url.pathname);
  } catch { return false; }
}

function parseEmbeddedJsonAt(source, start) {
  const text = String(source || '');
  const first = text[start];
  if (first !== '{' && first !== '[') return null;
  const stack = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      if (stack.pop() !== expected) return null;
      if (!stack.length) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

function walkVkObjects(value, visit, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  visit(value);
  if (Array.isArray(value)) {
    for (const child of value) walkVkObjects(child, visit, seen);
  } else {
    for (const child of Object.values(value)) walkVkObjects(child, visit, seen);
  }
}

function extractVkMediaCandidates(html, pageUrl) {
  // Keep the original JSON escapes intact until JSON.parse has decoded the
  // document. Replacing \\u0026 before parsing can corrupt nested JSON strings
  // (for example player.params) and silently drop otherwise valid CDN entries.
  const rawSource = decodeEntities(String(html || '')).replace(/&amp;/gi, '&');
  const source = rawSource
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u002f/gi, '/')
    .replace(/\\x26/gi, '&')
    .replace(/\\x3d/gi, '=')
    .replace(/\\x2f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&#x2f;/gi, '/');
  const found = new Map();
  const add = (raw, label = '') => {
    let candidate = String(raw || '').replace(/\\u0026/gi, '&').replace(/\\\//g, '/').trim();
    candidate = candidate.replace(/\\u003d/gi, '=').replace(/\\u002f/gi, '/');
    try {
      const url = new URL(candidate, pageUrl);
      if (url.protocol !== 'https:' || url.username || url.password) return;
      const host = url.hostname.toLowerCase();
      if (host === 'vk.com' || host.endsWith('.vk.com') ||
          host === 'vkvideo.ru' || host.endsWith('.vkvideo.ru')) return;
      if (url.href.length > 8192) return;
      const key = String(label || '').toLowerCase();
      const qualityMatch = key.match(/(?:^|[^0-9])(2160|1440|1080|720|480|360)(?:p)?(?:$|[^0-9])/i);
      const extensionMatch = url.href.match(/\.(?:m3u8|mp4|mpd)(?:$|[?#])/i);
      const knownCdn = /(?:^|\.)(?:okcdn\.ru|vkuservideo\.net|vkuserlive\.net|vkuser\.net|userapi\.com)$/i.test(host);
      // Do not mistake unrelated third-party URLs embedded in player HTML for VK media.
      if (!knownCdn) return;
      const knownFormat = /^(?:mp4|url|cache)[_-]?(?:2160|1440|1080|720|480|360)$/.test(key) ||
        /^(?:hls|hls_live|hls_ondemand|dash|dash_live|dash_ondemand|dash_sep|dash_streams)$/.test(key);
      if (!extensionMatch && !(knownCdn && knownFormat)) return;
      const height = Number(qualityMatch?.[1]) ||
        (/(?:2160|1440|1080)/.test(key) ? Number(key.match(/2160|1440|1080/)[0]) : 0) ||
        (/(?:720|480|360)/.test(key) ? Number(key.match(/720|480|360/)[0]) : 0) ||
        (/\.m3u8/i.test(url.pathname) || /^hls/.test(key) ? 1080 : 720);
      const format = key || (extensionMatch?.[0] || '').replace(/^\./, '').toLowerCase();
      const old = found.get(url.href);
      if (!old || height > old.height) found.set(url.href, { url: url.href, height, format, host });
    } catch {}
  };

  const inspectObject = root => walkVkObjects(root, object => {
    for (const [key, value] of Object.entries(object)) {
      if (typeof value === 'string' && /^(?:mp4|url|cache)[_-]?(?:2160|1440|1080|720|480|360)$|^(?:hls|hls_live|hls_ondemand|dash|dash_live|dash_ondemand|dash_sep|dash_streams)$/i.test(key)) {
        add(value, key);
      }
    }
  });

  // Parse the untouched JSON first so escaped backslashes inside nested
  // player.params strings remain valid. Fall back to normalized HTML fragments.
  let parsedJson = false;
  try { inspectObject(JSON.parse(rawSource)); parsedJson = true; } catch {}
  if (!parsedJson) {
    try { inspectObject(JSON.parse(source)); } catch {}
  }

  // New VK player pages prefetch video.get results into window.cur.apiPrefetchCache.
  const prefetchMarker = source.indexOf('"apiPrefetchCache"');
  if (prefetchMarker >= 0) {
    const arrayStart = source.indexOf('[', prefetchMarker);
    if (arrayStart >= 0) inspectObject(parseEmbeddedJsonAt(source, arrayStart));
  }

  // Older embeds expose playerParams directly in the page.
  for (const match of source.matchAll(/(?:var\s+playerParams\s*=|window\.PlayerParams\s*=|playerParams\s*:)\s*(\{[\s\S]{1,250000}?\})\s*;?/gi)) {
    try { inspectObject(JSON.parse(match[1])); } catch {}
  }

  // Legacy direct media URLs remain supported in HTML/player pages. For a
  // valid JSON payload, scanning serialized nested JSON strings can truncate
  // escaped query separators (\\u0026) and create duplicate partial URLs;
  // structured media keys have already been inspected above.
  if (!parsedJson) {
    for (const match of source.matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) add(match[0], '');
  }
  return sortVkMediaCandidates([...found.values()]);
}

function vkCandidatePlaybackRank(candidate) {
  const format = String(candidate?.format || '').toLowerCase();
  // DASH_SEP is VK's separate audio/video DASH representation. Prefer it over
  // a progressive MP4 when available so the player can discover the MPD's
  // language-tagged audio AdaptationSets instead of being locked to one muxed track.
  if (format === 'dash_streams') return 6;
  if (format === 'dash_sep') return 5;
  if (/^(?:mp4|url|cache)(?:[_-]?(?:2160|1440|1080|720|480|360))?$/.test(format)) return 4;
  if (/^hls(?:_|$)/.test(format) || /\.m3u8(?:$|[?#])/i.test(String(candidate?.url || ''))) return 3;
  if (/^dash(?:_|$)/.test(format) || /\.mpd(?:$|[?#])/i.test(String(candidate?.url || ''))) return 2;
  return 0;
}

function sortVkMediaCandidates(candidates) {
  return [...candidates].sort((a, b) =>
    vkCandidatePlaybackRank(b) - vkCandidatePlaybackRank(a) ||
    Number(b.height || 0) - Number(a.height || 0)
  );
}

function extractVkVideoId(url) {
  try {
    const parsed = new URL(url);
    const oid = parsed.searchParams.get('oid');
    const id = parsed.searchParams.get('id');
    if (oid && id && /^-?\d+$/.test(oid) && /^\d+$/.test(id)) return oid + '_' + id;
    const match = parsed.pathname.match(/\/(?:video|clip)(-?\d+_\d+)/i);
    return match?.[1] || '';
  } catch { return ''; }
}

function parseVkJsonValue(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text || (text[0] !== '{' && text[0] !== '[')) return value;
  try { return JSON.parse(text); } catch { return value; }
}


function summarizeVkAudioMetadata(responseText) {
  let text = String(responseText || '').trim();
  if (text.startsWith('<!--')) text = text.slice(4).trim();
  let payload = null;
  try { payload = JSON.parse(text); } catch {}
  const findings = [];
  const visited = new Set();
  const sensitiveKey = /token|cookie|secret|signature|(^|[_-])sig($|[_-])|auth|expires|session|csrf|track[_-]?code|web[_-]?token/i;
  const relevantKey = /audio|lang|track|label|subtitle|caption|preselect|media.?type|mime.?type|codec/i;
  const safeValue = (key, value) => {
    if (sensitiveKey.test(key)) return '[redacted]';
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (/^https?:\/\//i.test(trimmed)) {
        try {
          const parsed = new URL(trimmed);
          return parsed.origin + parsed.pathname + (parsed.search ? '?[query-redacted]' : '');
        } catch { return '[url-redacted]'; }
      }
      return trimmed.replace(/([?&](?:token|tkn|auth|sig|signature|key|expires?|session|csrf)=)[^&\s"'<>]+/gi, '$1[redacted]').slice(0, 180);
    }
    if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
    return Array.isArray(value) ? '[array:' + value.length + ']' : '[object]';
  };
  const walk = (value, currentPath, depth) => {
    if (!value || typeof value !== 'object' || depth > 12 || findings.length >= 80 || visited.has(value)) return;
    visited.add(value);
    const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item]) : Object.entries(value);
    const keys = entries.map(([key]) => key);
    if (keys.some(key => relevantKey.test(key))) {
      const fields = {};
      for (const [key, child] of entries.slice(0, 35)) {
        if (relevantKey.test(key) || sensitiveKey.test(key) || ['id','type','name','value','default','selected','enabled','available'].includes(key.toLowerCase())) {
          fields[key] = safeValue(key, child);
        }
      }
      findings.push({ path: currentPath.slice(0, 240), fields });
    }
    for (const [key, child] of entries) {
      if (child && typeof child === 'object') walk(child, currentPath + '.' + key, depth + 1);
      else if (typeof child === 'string' && /^[\s]*[\[{]/.test(child)) {
        try { walk(JSON.parse(child), currentPath + '.' + key + ' [json]', depth + 1); } catch {}
      }
    }
  };
  if (payload) walk(payload, '$', 0);
  const rawContexts = [];
  const raw = String(responseText || '');
  const pattern = /audio|language|lang(?:uage)?|track|subtitle|caption/ig;
  for (const match of raw.matchAll(pattern)) {
    if (rawContexts.length >= 16) break;
    const start = Math.max(0, match.index - 180);
    const end = Math.min(raw.length, match.index + 300);
    const snippet = raw.slice(start, end)
      .replace(/https?:\\?\/\\?\/[^\s"'<>\\]+/gi, '[url-redacted]')
      .replace(/(["']?(?:token|tkn|auth|sig|signature|key|expires?|session|csrf|track[_-]?code|web[_-]?token)["']?\s*[:=]\s*["'])[^"']*(["'])/gi, '$1[redacted]$2')
      .replace(/([?&](?:token|tkn|auth|sig|signature|key|expires?|session|csrf)=)[^&\s"'<>\\]+/gi, '$1[redacted]')
      .replace(/\s+/g, ' ')
      .slice(0, 420);
    if (!rawContexts.includes(snippet)) rawContexts.push(snippet);
  }
  return { findings, rawContexts };
}

function extractVkApiCandidates(responseText, pageUrl) {
  let text = String(responseText || '').trim();
  if (text.startsWith('<!--')) text = text.slice(4).trim();
  let payload;
  try { payload = JSON.parse(text); } catch { return []; }
  // VK has returned player params both as objects and as JSON-encoded strings.
  const found = [...extractVkMediaCandidates(JSON.stringify(payload), pageUrl)];
  walkVkObjects(payload, object => {
    const player = parseVkJsonValue(object.player);
    const params = parseVkJsonValue(player?.params);
    if (params && typeof params === 'object') found.push(...extractVkMediaCandidates(JSON.stringify(params), pageUrl));
    const files = parseVkJsonValue(object.files);
    if (files && typeof files === 'object') found.push(...extractVkMediaCandidates(JSON.stringify(files), pageUrl));
    const directParams = parseVkJsonValue(object.playerParams || object.player_params);
    if (directParams && typeof directParams === 'object') found.push(...extractVkMediaCandidates(JSON.stringify(directParams), pageUrl));
  });
  const unique = new Map();
  for (const item of found) if (!unique.has(item.url)) unique.set(item.url, item);
  return sortVkMediaCandidates([...unique.values()]);
}


function summarizeVkPlayerScripts(html, pageUrl) {
  const found = new Map();
  for (const match of String(html || '').matchAll(/<script\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1/gi)) {
    try {
      const parsed = new URL(match[2].replace(/&amp;/g, '&'), pageUrl);
      if (parsed.protocol !== 'https:' || !/(^|\.)vk\.com$/i.test(parsed.hostname)) continue;
      if (!found.has(parsed.href)) found.set(parsed.href, {
        host: parsed.hostname.toLowerCase(),
        path: parsed.pathname,
        safeQuery: [...parsed.searchParams.entries()].filter(([key]) => !/token|sig|auth|key|hash|expires|session|csrf|cookie/i.test(key)).slice(0, 8)
      });
    } catch {}
    if (found.size >= 12) break;
  }
  return [...found.values()];
}

function summarizeVkPlayerScriptText(scriptText) {
  const text = String(scriptText || '');
  const findings = [];
  const targetedFindings = [];
  const requestContexts = [];
  const symbolContexts = [];
  const seen = new Set();
  const targetedPatterns = [
    ['audio_language_config', /\baudioLanguages\b/ig],
    ['default_audio_selection', /\bchooseFirstAudioStreamFromAdaptationSet\b/ig],
    ['audio_track_collection', /\baudio(?:Tracks|_tracks|Track|_track)\b/ig],
    ['audio_track_selection', /\b(?:set|select|choose|switch|change)(?:Current)?Audio(?:Track|Language|Stream)\b/ig],
    ['audio_stream_state', /\b(?:desiredState\.audioStream|audioStream\.getState|audioStream\.startTransitionTo|availableAudioStreams|currentAudioStream)\b/ig],
    ['track_identifier', /\b(?:audio|track)(?:Id|ID|_id|_key)\b/ig],
    ['audio_language_fields', /\b(?:audioLang|audio_language|languageCode|langCode)\b/ig],
    ['dash_representation', /\b(?:DASH_SEP|dash_sep|AdaptationSet|ContentComponent|Preselection)\b/ig],
    ['video_api', /\b(?:al_video\.php|video\.get|apiPrefetchCache)\b/ig],
    ['manifest_handling', /\b(?:manifest|mpd|Period|Representation)\b/ig]
  ];
  const redactSnippet = value => String(value || '')
    .replace(/https?:\/\/[^\s"'<>\\]+/gi, value => {
      try {
        const parsed = new URL(value);
        return parsed.origin + parsed.pathname + (parsed.search ? '?[query-redacted]' : '');
      } catch { return '[url-redacted]'; }
    })
    .replace(/(["']?(?:token|tkn|auth|sig|signature|key|expires?|session|csrf|cookie|track[_-]?code|web[_-]?token)["']?\s*[:=]\s*["'])[^"']*(["'])/gi, '$1[redacted]$2')
    .replace(/([?&](?:token|tkn|auth|sig|signature|key|expires?|session|csrf)=)[^&\s"'<>]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .slice(0, 620);
  const addContext = (target, match, category) => {
    const start = Math.max(0, match.index - 260);
    const end = Math.min(text.length, match.index + 520);
    const snippet = redactSnippet(text.slice(start, end));
    const key = category + ':' + snippet;
    if (seen.has(key)) return;
    seen.add(key);
    const prefix = text.slice(Math.max(0, match.index - 1200), match.index);
    const functionMatches = [...prefix.matchAll(/(?:function\s*([$\w]+)\s*\(|(?:^|[;,{}])\s*([$\w]+)\s*:\s*function\s*\(|(?:^|[;,{}])\s*([$\w]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/g)];
    const nearestFunction = functionMatches.length ? functionMatches[functionMatches.length - 1] : null;
    const functionHint = nearestFunction
      ? String(nearestFunction[1] || nearestFunction[2] || nearestFunction[3] || '').slice(0, 100)
      : '';
    target.push({
      category,
      offset: match.index,
      functionHint,
      context: snippet
    });
  };
  const keywordCounts = {};
  for (const [category, pattern] of targetedPatterns) {
    pattern.lastIndex = 0;
    let count = 0;
    for (const match of text.matchAll(pattern)) {
      count++;
      if (targetedFindings.length < 48) addContext(targetedFindings, match, category);
    }
    keywordCounts[category] = count;
  }
  // Capture the exact audio-selection state and setter call sites separately.
  const symbolPatterns = [
    ['set_audio_stream_call', /\bsetAudioStream\s*\(/ig],
    ['audio_stream_state_symbol', /(?:desiredState\.audioStream|audioStream\.getState|audioStream\.startTransitionTo)/ig],
    ['available_audio_streams', /(?:availableAudioStreams|currentAudioStream)\$?/ig],
    ['audio_variant_selection', /(?:kind\s*===?\s*["']audio|trackId\s*===?|language\s*===?)/ig]
  ];
  for (const [category, pattern] of symbolPatterns) {
    for (const match of text.matchAll(pattern)) {
      if (symbolContexts.length >= 40) break;
      addContext(symbolContexts, match, category);
    }
  }
  // Inspect request construction only when it is close to audio/track logic.
  const requestPattern = /(?:fetch\s*\(|XMLHttpRequest|\.open\s*\(|axios\.(?:get|post)|\.ajax\s*\()/ig;
  for (const match of text.matchAll(requestPattern)) {
    const nearby = text.slice(Math.max(0, match.index - 900), Math.min(text.length, match.index + 1500));
    if (!/(?:audio|track|manifest|dash|video\.get|al_video)/i.test(nearby)) continue;
    addContext(requestContexts, match, 'audio_related_request');
    if (requestContexts.length >= 24) break;
  }
  // Preserve the old generic findings for compatibility, but keep them after
  // the audio-specific evidence so generic "lang" matches cannot crowd it out.
  const genericPattern = /(?:audio|language|lang(?:uage)?|track|subtitle|caption|apiPrefetchCache|video\.get|al_video\.php|manifest|dash_sep)/ig;
  for (const match of text.matchAll(genericPattern)) {
    if (findings.length >= 24) break;
    const start = Math.max(0, match.index - 220);
    const end = Math.min(text.length, match.index + 420);
    const snippet = redactSnippet(text.slice(start, end));
    if (!seen.has('generic:' + snippet)) {
      seen.add('generic:' + snippet);
      findings.push(snippet);
    }
  }
  return {
    bytes: Buffer.byteLength(text),
    keywordCounts,
    targetedFindings,
    requestContexts,
    symbolContexts,
    findings
  };
}

async function inspectVkPlayerScripts(html, pageUrl, headers) {
  const scripts = summarizeVkPlayerScripts(html, pageUrl);
  const inspected = [];
  for (const script of scripts.slice(0, 8)) {
    let fullUrl = '';
    try {
      const parsed = new URL(script.path, pageUrl);
      for (const [key, value] of (script.safeQuery || [])) parsed.searchParams.set(key, value);
      fullUrl = parsed.href;
    } catch {}
    if (!fullUrl) continue;
    let response = null;
    try {
      response = await cfRequest(fullUrl, {
        timeoutMs: 9000,
        headers: { ...headers, Referer: pageUrl, Accept: '*/*' }
      });
    } catch {}
    const body = response?.status === 200 ? String(response.text || '') : '';
    const summary = body ? summarizeVkPlayerScriptText(body) : null;
    inspected.push({
      host: script.host,
      path: script.path,
      status: response?.status || 0,
      bodyLength: body.length,
      keywordCounts: summary?.keywordCounts || {},
      targetedFindings: summary?.targetedFindings || [],
      requestContexts: summary?.requestContexts || [],
      symbolContexts: summary?.symbolContexts || [],
      audioContexts: summary?.findings || []
    });
  }
  return { discoveredCount: scripts.length, inspected };
}


function extractVkApiBootstrap(pageText) {
  const source = String(pageText || '');
  const marker = source.search(/(?:vkApi|window\.vk)\s*\.\s*setApiConfig|setApiConfig\s*\(/i);
  const scope = marker >= 0 ? source.slice(Math.max(0, marker - 500), marker + 8000) : source;
  const tokenMatch = scope.match(/(?:accessToken|access_token)\s*[:=]\s*(["'])([^"']{8,})\1/i);
  const versionMatch = scope.match(/(?:apiVersion|version|\bv)\s*[:=]\s*(["'])([^"']{1,20})\1/i);
  const authorizationHeader = /authorizationHeader\s*:\s*true/i.test(scope);
  return {
    accessToken: tokenMatch?.[2] || '',
    version: versionMatch?.[2] || '',
    authorizationHeader,
    configMarkerFound: marker >= 0
  };
}

async function inspectVkVideoGetEmbed(url, videoId, bootstrapText = '', playerHtml = '', pageCookies = '', options = {}) {
  const report = { attempted: false, host: '', status: 0, contentType: '', bodyLength: 0, requestFields: [], authTokenFound: false, apiVersion: '', authorizationHeader: false, configMarkerFound: false, responseKeys: [], videoKeys: [], videoDataKeys: [], filesKeys: [], directAudioTracks: [], dashManifests: [], apiError: '' };
  const deadlineAt = Date.now() + Math.max(1000, Number(options.maxDurationMs) || 10000);
  const remainingMs = () => Math.max(0, deadlineAt - Date.now());
  const boundedTimeout = maximum => Math.max(500, Math.min(maximum, remainingMs()));
  const [ownerId, numericVideoId] = String(videoId || '').split('_');
  if (!/^-?\d+$/.test(ownerId || '') || !/^\d+$/.test(numericVideoId || '')) {
    report.reason = 'owner_or_video_id_missing';
    return report;
  }
  let parsedUrl;
  try { parsedUrl = new URL(url); } catch { report.reason = 'invalid_player_url'; return report; }
  const getParam = (...names) => {
    for (const name of names) {
      const value = parsedUrl.searchParams.get(name);
      if (value) return value;
    }
    return '';
  };
  let bootstrapHash = '';
  let bootstrapTrackCode = '';
  let bootstrapAccessToken = '';
  let playerParamsKeys = [];
  let playerApiConfigKeys = [];
  try {
    let source = String(bootstrapText || '').trim();
    if (source.startsWith('<!--')) source = source.slice(4).trim();
    const root = JSON.parse(source);
    walkVkObjects(root, object => {
      if (String(object?.id ?? '') !== numericVideoId) return;
      if (String(object?.owner_id ?? '') !== ownerId) return;
      if (!bootstrapHash && typeof object.access_key === 'string') bootstrapHash = object.access_key;
      if (!bootstrapTrackCode && typeof object.track_code === 'string') bootstrapTrackCode = object.track_code;
      for (const [key, value] of Object.entries(object || {})) {
        if (/^(?:access_token|accessToken)$/i.test(key) && typeof value === 'string' && !bootstrapAccessToken) bootstrapAccessToken = value;
      }
      const player = parseVkJsonValue(object?.player);
      const rawParams = parseVkJsonValue(player?.params);
      const paramItems = Array.isArray(rawParams) ? rawParams : rawParams && typeof rawParams === 'object' ? [rawParams] : [];
      for (const item of paramItems) {
        if (!item || typeof item !== 'object') continue;
        if (!playerParamsKeys.length) playerParamsKeys = Object.keys(item).slice(0, 100);
        const apiConfig = item.apiConfig || item.api_config || item.api;
        if (apiConfig && typeof apiConfig === 'object') {
          if (!playerApiConfigKeys.length) playerApiConfigKeys = Object.keys(apiConfig).slice(0, 60);
          if (!bootstrapAccessToken) bootstrapAccessToken = String(apiConfig.accessToken || apiConfig.access_token || '');
        }
      }
    });
  } catch {}
  const apiBootstrap = extractVkApiBootstrap(playerHtml);
  let apiAccessToken = apiBootstrap.accessToken || bootstrapAccessToken;
  report.authTokenFound = Boolean(apiAccessToken);
  report.playerParamsKeys = playerParamsKeys;
  report.playerApiConfigKeys = playerApiConfigKeys;
  report.apiVersion = apiBootstrap.version || '5.293';
  report.authorizationHeader = apiBootstrap.authorizationHeader;
  report.configMarkerFound = apiBootstrap.configMarkerFound;
  report.authConfigFound = false;
  report.webTokenAttempted = false;
  report.webTokenStatus = 0;
  report.webTokenResponseKeys = [];
  report.webTokenError = '';
  report.playerHost = parsedUrl.hostname;
  if (!apiAccessToken) {
    try {
      if (remainingMs() < 700) throw new Error('embed_deadline_exhausted_before_auth_bundle');
      const coreBundleResponse = await fetch('https://st.vk.com/dist/projects/vkvideo-embed/entrypoints/core_spa.773b8f46.js', {
        headers: { Accept: '*/*', 'User-Agent': SOROZATCC_RESOLVER_UA },
        signal: AbortSignal.timeout(boundedTimeout(6000))
      });
      const bundleText = coreBundleResponse.ok ? await coreBundleResponse.text() : '';
      report.coreBundleStatus = coreBundleResponse.status || 0;
      report.coreBundleBytes = bundleText.length;
      const authConfigMatch = bundleText.match(/let a=\d+,d=\d+,\{clientSecret:c,clientId:l,authClientId:h\}=\(r=\d+,s="([^"]+)",n=(\d+)/);
      const clientIdMatch = bundleText.match(/let a=\d+,d=\d+,\{clientSecret:c,clientId:l,authClientId:h\}=\(r=(\d+),s="[^"]+",n=\d+/);
      const clientSecret = authConfigMatch?.[1] || '';
      const clientId = clientIdMatch?.[1] || '';
      const apiVersion = bundleText.match(/u="(5\.\d+)"/)?.[1] || report.apiVersion;
      report.authConfigFound = Boolean(clientId && clientSecret);
      report.apiVersion = apiVersion;
      if (clientId && clientSecret) {
        report.webTokenAttempted = true;
        const tokenBody = new URLSearchParams({
          client_secret: clientSecret,
          client_id: clientId,
          scopes: 'audio_anonymous,video_anonymous,photos_anonymous,profile_anonymous',
          isApiOauthAnonymEnabled: 'false',
          version: '1',
          app_id: clientId,
          device_id: crypto.randomUUID()
        }).toString();
        report.tokenAttempts = [];
        const tokenTargets = [
          { host: 'login.vk.com', path: '/?act=get_anonym_token', kind: 'legacy-login-com' },
          { host: 'login.vk.ru', path: '/?act=get_anonym_token', kind: 'legacy-login-ru' },
          { host: 'api.vk.com', path: '/method/auth.getAnonymToken', kind: 'api-gateway-com' },
          { host: 'api.vk.ru', path: '/method/auth.getAnonymToken', kind: 'api-gateway-ru' }
        ];
        for (const target of tokenTargets) {
          if (remainingMs() < 700) break;
          const gateway = target.kind.startsWith('api-gateway');
          const body = gateway
            ? new URLSearchParams({
                client_secret: clientSecret,
                scopes: 'audio_anonymous,video_anonymous,photos_anonymous,profile_anonymous',
                device_id: crypto.randomUUID(),
                app_id: clientId,
                v: apiVersion
              }).toString()
            : tokenBody;
          const tokenUrl = 'https://' + target.host + target.path;
          const tokenResponse = await cfRequest(tokenUrl, {
            method: 'POST',
            body,
            timeoutMs: boundedTimeout(5000),
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json, text/plain, */*',
              Origin: parsedUrl.origin,
              Referer: url,
              'X-Requested-With': 'XMLHttpRequest',
              'User-Agent': SOROZATCC_RESOLVER_UA
            }
          });
          const responseText = String(tokenResponse?.text || '');
          let tokenPayload = null;
          try { tokenPayload = JSON.parse(responseText); } catch {}
          const attempt = {
            kind: target.kind,
            status: tokenResponse?.status || 0,
            contentType: String(tokenResponse?.headers?.['content-type'] || ''),
            bodyLength: responseText.length,
            payloadType: Array.isArray(tokenPayload) ? 'array' : tokenPayload === null ? 'unparsed_or_null' : typeof tokenPayload,
            responseKeys: tokenPayload && typeof tokenPayload === 'object' ? Object.keys(tokenPayload).slice(0, 20) : [],
            nestedResponseKeys: tokenPayload?.response && typeof tokenPayload.response === 'object' ? Object.keys(tokenPayload.response).slice(0, 20) : [],
            profileCount: Array.isArray(tokenPayload?.response?.profiles) ? tokenPayload.response.profiles.length : 0,
            profileKeys: tokenPayload?.response?.profiles?.[0] && typeof tokenPayload.response.profiles[0] === 'object' ? Object.keys(tokenPayload.response.profiles[0]).slice(0, 20) : [],
            error: String(tokenPayload?.error?.error_msg || tokenPayload?.error?.error_code || tokenPayload?.error_description || ''),
            preview: responseText.slice(0, 260)
              .replace(/("(?:access_token|token|client_secret|secret|hash)"\s*:\s*")[^"]+/gi, '$1[redacted]')
              .replace(/(access_token|token|client_secret|secret|hash)=([^&\s"]+)/gi, '$1=[redacted]')
          };
          report.tokenAttempts.push(attempt);
          report.webTokenStatus = attempt.status;
          report.webTokenContentType = attempt.contentType;
          report.webTokenBodyLength = attempt.bodyLength;
          report.webTokenPayloadType = attempt.payloadType;
          report.webTokenResponseKeys = attempt.responseKeys;
          report.webTokenNestedResponseKeys = attempt.nestedResponseKeys;
          report.webTokenError = attempt.error;
          const candidates = [
            tokenPayload,
            tokenPayload?.response,
            tokenPayload?.data,
            ...(Array.isArray(tokenPayload?.response?.profiles) ? tokenPayload.response.profiles : [])
          ];
          for (const candidate of candidates) {
            if (!candidate || typeof candidate !== 'object') continue;
            apiAccessToken = String(candidate.token || candidate.access_token || '');
            if (apiAccessToken) break;
          }
          if (apiAccessToken) {
            report.webTokenPath = target.kind;
            break;
          }
        }
      }
    } catch (error) {
      report.webTokenError = String(error?.message || error).slice(0, 240);
    }
  }
  report.authTokenFound = Boolean(apiAccessToken);
  report.accessTokenReceived = Boolean(apiAccessToken);
  const params = {
    owner_id: ownerId,
    video_id: numericVideoId,
    ref_url: getParam('ref_url') || 'https://sorozat.cc/',
    v: report.apiVersion
  };
  const hash = getParam('hash', 'h', 'access_key') || bootstrapHash;
  const partnerName = getParam('partner_name', 'partnerName');
  const trackCode = getParam('track_code', 'trackCode') || bootstrapTrackCode;
  if (hash) params.hash = hash;
  if (partnerName) params.partner_name = partnerName;
  if (trackCode) params.track_code = trackCode;
  if (apiAccessToken && !apiBootstrap.authorizationHeader) params.access_token = apiAccessToken;
  report.requestFields = Object.keys(params);
  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json, text/plain, */*',
    Origin: parsedUrl.origin,
    Referer: url,
    'User-Agent': SOROZATCC_RESOLVER_UA
  };
  if (pageCookies) headers.Cookie = pageCookies;
  if (apiAccessToken && apiBootstrap.authorizationHeader) headers.Authorization = 'Bearer ' + apiAccessToken;
  let payload = null;
  let video = null;
  let videoData = null;
  let files = null;
  for (const domain of ['api.vk.ru', 'api.vk.com']) {
    if (remainingMs() < 700) break;
    report.attempted = true;
    report.host = domain;
    const response = await cfRequest('https://' + domain + '/method/video.getEmbed', {
      method: 'POST',
      body: new URLSearchParams(params).toString(),
      timeoutMs: boundedTimeout(6000),
      headers
    });
    report.status = response?.status || 0;
    report.contentType = String(response?.headers?.['content-type'] || '');
    report.bodyLength = String(response?.text || '').length;
    if (!response?.text) continue;
    try { payload = JSON.parse(response.text); } catch { payload = null; }
    if (payload && typeof payload === 'object') {
      report.responseKeys = Object.keys(payload).slice(0, 40);
      report.apiError = String(payload.error?.error_msg || payload.error?.error_code || '');
      video = payload.video || payload.response?.video || null;
      videoData = video?.data || video || null;
      files = parseVkJsonValue(videoData?.files || video?.files || null);
      if (video) break;
    }
  }
  if (!video) {
    report.reason = report.apiError ? 'video_get_embed_api_error' : 'video_get_embed_video_missing';
    return report;
  }
  report.videoKeys = Object.keys(video || {}).slice(0, 60);
  report.videoDataKeys = Object.keys(videoData || {}).slice(0, 80);
  report.filesKeys = files && typeof files === 'object' ? Object.keys(files).slice(0, 40) : [];
  report.videoHeight = Number(video?.height || videoData?.height || 0);
  Object.defineProperty(report, '_files', { value: files && typeof files === 'object' ? files : {}, enumerable: false });
  const audioKeys = /^(?:audio|audio_tracks|audioTracks|audio_streams|audioStreams|availableAudioStreams)$/i;
  walkVkObjects(videoData, object => {
    for (const [key, value] of Object.entries(object || {})) {
      if (!audioKeys.test(key) || !Array.isArray(value)) continue;
      for (const item of value.slice(0, 20)) {
        if (!item || typeof item !== 'object') continue;
        report.directAudioTracks.push({
          id: String(item.trackId ?? item.track_id ?? item.id ?? ''),
          language: String(item.language ?? item.lang ?? ''),
          label: String(item.label ?? item.name ?? ''),
          codec: String(item.codec ?? item.codecs ?? ''),
          isDefault: Boolean(item.isDefault ?? item.is_default ?? item.default)
        });
      }
    }
  });
  const fileEntries = files && typeof files === 'object' ? Object.entries(files) : [];
  if (options.probeManifests === false) return report;
  const dashEntries = fileEntries.filter(([key, value]) => /dash/i.test(key) && (options.probeManifests !== 'dash_streams' || key === 'dash_streams') && typeof value === 'string' && /^https:\/\//i.test(value)).slice(0, 4);
  for (const [key, manifestUrl] of dashEntries) {
    const item = { fileKey: key, host: '', status: 0, contentType: '', bytes: 0, audioAdaptationSets: [] };
    try { item.host = new URL(manifestUrl).hostname.toLowerCase(); } catch {}
    let manifest = await cfRequest(manifestUrl, {
      timeoutMs: boundedTimeout(5000),
      headers: {
        Referer: url,
        Origin: parsedUrl.origin,
        'User-Agent': SOROZATCC_RESOLVER_UA,
        Accept: 'application/dash+xml,application/xml,text/xml,*/*;q=0.8'
      }
    });
    if (!manifest?.status) {
      try {
        const response = await fetch(manifestUrl, {
          headers: {
            Referer: url,
            Origin: parsedUrl.origin,
            'User-Agent': SOROZATCC_RESOLVER_UA,
            Accept: 'application/dash+xml,application/xml,text/xml,*/*;q=0.8'
          },
          signal: AbortSignal.timeout(boundedTimeout(5000))
        });
        manifest = { status: response.status, text: await response.text(), headers: Object.fromEntries(response.headers.entries()) };
      } catch (error) {
        item.fetchError = String(error?.message || error).slice(0, 240);
      }
    }
    item.status = manifest?.status || 0;
    item.contentType = String(manifest?.headers?.['content-type'] || '');
    const xml = String(manifest?.text || '');
    item.bytes = Buffer.byteLength(xml);
    const parseAttrs = source => Object.fromEntries([...String(source || '').matchAll(/([\w:.-]+)\s*=\s*(["'])(.*?)\2/g)].map(match => [match[1], match[3]]));
    for (const match of xml.matchAll(/<(?:[\w.-]+:)?AdaptationSet\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?AdaptationSet\s*>/gi)) {
      const attributes = parseAttrs(match[1]);
      const body = match[2] || '';
      const mimeType = attributes.mimeType || '';
      const contentType = attributes.contentType || (/^audio\//i.test(mimeType) ? 'audio' : '');
      const codecs = attributes.codecs || '';
      if (contentType.toLowerCase() !== 'audio' && !/^audio\//i.test(mimeType) && !/mp4a|opus|ac-3|ec-3/i.test(codecs)) continue;
      const label = body.match(/<(?:[\w.-]+:)?Label\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?Label\s*>/i)?.[1] || '';
      const representations = [...body.matchAll(/<(?:[\w.-]+:)?Representation\b([^>]*?)\/?\s*>/gi)].map(m => {
        const rep = parseAttrs(m[1]);
        return { id: rep.id || '', bandwidth: rep.bandwidth || '', codecs: rep.codecs || '' };
      });
      item.audioAdaptationSets.push({
        id: attributes.id || '',
        language: attributes.lang || attributes['xml:lang'] || '',
        label: label.replace(/<[^>]+>/g, '').trim(),
        mimeType,
        codecs,
        representationCount: representations.length,
        representations
      });
    }
    report.dashManifests.push(item);
  }
  return report;
}

async function resolveVkPlayerPage(url, debugCollector = null) {
  const debug = { stage: 'request', inputHost: '' };
  try { debug.inputHost = new URL(url).hostname.toLowerCase(); } catch {}
  const recordDebug = () => {
    if (Array.isArray(debugCollector)) debugCollector.push({ ...debug });
    else {
      if (!globalThis.__sorozatVkResolverDebug) globalThis.__sorozatVkResolverDebug = [];
      globalThis.__sorozatVkResolverDebug.push({ ...debug });
    }
  };
  const fail = reason => { debug.reason = reason; recordDebug(); return null; };
  if (!isVkPlayerUrl(url)) return fail('unsupported_vk_player_url');
  const headers = {
    Referer: BASE_URL + '/',
    Origin: 'https://vk.com',
    'User-Agent': SOROZATCC_RESOLVER_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  };
  const page = await cfRequest(url, { timeoutMs: 12000, headers });
  if (!page) return fail('vk_player_request_failed');
  debug.status = page.status;
  debug.bodyLength = String(page.text || '').length;
  try { debug.finalHost = new URL(page.finalUrl || url).hostname.toLowerCase(); } catch {}
  if (page.status !== 200 || !page.text) return fail('vk_player_http_not_200');

  let candidates = extractVkMediaCandidates(page.text, page.finalUrl || url);
  debug.htmlCandidateCount = candidates.length;
  // Avoid downloading multiple player bundles in the live resolver. The
  // video.getEmbed response and its DASH manifest provide the actual audio tracks.
  // The page cache can be incomplete or stale. Supplement it with the
  // canonical al_video.php response whenever a VK video ID is available.
  const videoId = extractVkVideoId(page.finalUrl || url) || extractVkVideoId(url);
  debug.videoIdFound = Boolean(videoId);
  if (videoId) {
    const api = await cfRequest('https://vk.com/al_video.php?act=show', {
      method: 'POST',
      body: new URLSearchParams({ act: 'show', al: '1', video: videoId }).toString(),
      timeoutMs: 12000,
      headers: {
        ...headers,
        Referer: page.finalUrl || url,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: '*/*'
      }
    });
    debug.apiStatus = api?.status || 0;
    debug.apiBodyLength = String(api?.text || '').length;
    debug.apiAudioMetadata = summarizeVkAudioMetadata(api?.text || '');
    debug.pageAudioMetadata = summarizeVkAudioMetadata(page.text);
    const embedData = await inspectVkVideoGetEmbed(
      page.finalUrl || url,
      videoId,
      api?.text || '',
      page.text,
      page.headers?.['set-cookie'] || '',
      { probeManifests: 'dash_streams', maxDurationMs: 9000 }
    );
    if (process.env.SOROZATCC_VK_EMBED_DIAGNOSTIC === '1') debug.videoGetEmbed = embedData;
    const apiCandidates = api?.status === 200
      ? extractVkApiCandidates(api.text, page.finalUrl || url)
      : [];
    const dashStreamsUrl = embedData?._files?.dash_streams;
    const dashStreamsManifest = (embedData?.dashManifests || []).find(item => item.fileKey === 'dash_streams');
    const hasHungarianDashAudio = dashStreamsManifest?.status >= 200 &&
      dashStreamsManifest?.status < 300 &&
      (dashStreamsManifest.audioAdaptationSets || []).some(item => /^(?:hu|hun)(?:-|$)/i.test(item.language));
    if (typeof dashStreamsUrl === 'string' && hasHungarianDashAudio) {
      try {
        const parsedDash = new URL(dashStreamsUrl);
        candidates.push({
          url: dashStreamsUrl,
          height: Math.min(1080, Math.max(144, Number(embedData.videoHeight) || 720)),
          format: 'dash_streams',
          host: parsedDash.hostname.toLowerCase()
        });
      } catch {}
    }
    debug.apiCandidateCount = apiCandidates.length;
    const merged = new Map();
    for (const item of [...candidates, ...apiCandidates]) {
      const previous = merged.get(item.url);
      if (!previous || vkCandidatePlaybackRank(item) > vkCandidatePlaybackRank(previous) ||
          (vkCandidatePlaybackRank(item) === vkCandidatePlaybackRank(previous) && item.height > previous.height)) {
        merged.set(item.url, item);
      }
    }
    candidates = sortVkMediaCandidates([...merged.values()]);
  }

  candidates = candidates.filter(item => item.height <= 1080);
  debug.candidateCount = candidates.length;
  debug.candidateHeights = candidates.map(item => item.height);
  if (!candidates.length) return fail('vk_media_url_not_found');
  const selected = candidates[0];
  const selectedUrl = new URL(selected.url);
  debug.stage = 'resolved';
  debug.selectedHost = selectedUrl.hostname.toLowerCase();
  debug.selectedFormat = selected.format;
  debug.selectedHeight = selected.height;
  debug.selectedPath = selectedUrl.pathname;
  debug.selectedQueryKeys = [...selectedUrl.searchParams.keys()];
  recordDebug();
  return {
    url: selected.url,
    quality: selected.height + 'p',
    height: selected.height,
    format: selected.format,
    requestHeaders: {
      Referer: page.finalUrl || url,
      Origin: (() => { try { return new URL(page.finalUrl || url).origin; } catch { return 'https://vk.com'; } })(),
      'User-Agent': SOROZATCC_RESOLVER_UA
    }
  };
}

function mapVkStream(resolved, meta, sourceContext = null) {
  const url = String(resolved?.url || '').trim();
  const height = Number(resolved?.height || String(resolved?.quality || '').match(/\d+/)?.[0] || 0);
  if (!url || !Number.isFinite(height) || height <= 0 || height > 1080) return null;
  try {
    const parsed = new URL(url);
    const knownCdn = /(?:^|\.)(?:okcdn\.ru|vkuservideo\.net|vkuserlive\.net|vkuser\.net|userapi\.com)$/i.test(parsed.hostname); 
    const knownFormat = /^(?:mp4|url|cache)[_-]?(?:2160|1440|1080|720|480|360)$|^(?:hls|hls_live|hls_ondemand|dash|dash_live|dash_ondemand|dash_sep|dash_streams)$/i.test(String(resolved?.format || ''));
    if (parsed.protocol !== 'https:' || (!/\.(?:m3u8|mp4|mpd)(?:$|[?#])/i.test(parsed.href) && !(knownCdn && knownFormat))) return null;
  } catch { return null; }
  const title = String(meta.hungarianTitle || meta.englishTitle || 'Sorozat');
  const episodeTag = meta.type === 'series'
    ? 'S' + String(meta.season || 1).padStart(2, '0') + 'E' + String(meta.episode || 1).padStart(2, '0')
    : '';
  const quality = height >= 1080 ? '1080p' : height >= 720 ? '720p' : height + 'p';
  return {
    name: '[HU] Sorozat.cc VK ' + quality,
    title: title + (episodeTag ? '\n' + episodeTag + ' • ' : '\n') + '🇭🇺 Sorozat.cc • VK • ' + quality,
    url,
    ...(String(resolved?.format || '').toLowerCase().startsWith('dash') ? { type: 'dash' } : {}),
    quality,
    height,
    source: 'sorozatcc-vk',
    ...(sourceContext?.sourcePage ? { sourcePage: { ...sourceContext.sourcePage } } : {}),
    embed: {
      provider: 'vk.com',
      format: String(resolved?.format || ''),
      cdnHost: (() => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } })()
    },
    yearVerified: true,
    behaviorHints: {
      notWebReady: true,
      bingeGroup: 'hu-sorozatcc-vk-' + height,
      proxyHeaders: { request: {
        Referer: resolved.requestHeaders?.Referer || 'https://vk.com/',
        Origin: resolved.requestHeaders?.Origin || 'https://vk.com',
        'User-Agent': resolved.requestHeaders?.['User-Agent'] || SOROZATCC_RESOLVER_UA
      } }
    }
  };
}

async function resolveSourceUrl(record) {
  const sourceUrl = String(record.link || '').trim();
  let host = '';
  try { host = new URL(sourceUrl).hostname.toLowerCase(); } catch { return null; }

  if (host === 'streamruby.com' || host.endsWith('.streamruby.com') ||
      host === 'nuvorel.top' || host.endsWith('.nuvorel.top')) {
    const resolved = await resolveJwPlayerPage(sourceUrl);
    return resolved ? { ...resolved, quality: '' } : null;
  }

  if (host === 'vidmoly.biz' || host.endsWith('.vidmoly.biz') ||
      host === 'vidmoly.me' || host.endsWith('.vidmoly.me') ||
      host === 'vidmoly.to' || host.endsWith('.vidmoly.to')) {
    return resolveJwPlayerPage(sourceUrl);
  }

  if (/^(?:vidara\.(?:to|so)|vidvara\.fit|vidaraa\.cc)$/.test(host) || /\.(?:vidara\.(?:to|so)|vidvara\.fit|vidaraa\.cc)$/.test(host)) {
    return resolveVidaraPage(sourceUrl);
  }

  if (host === 'voe.sx' || host.endsWith('.voe.sx')) return resolveVoePage(sourceUrl);
  if (host === 'dood.pm' || host.endsWith('.dood.pm') || host === 'dood.to' || host.endsWith('.dood.to')) {
    return resolveDoodPage(sourceUrl);
  }

  return null;
}

function isSupportedLegacySorozatRecord(record) {
  try {
    const host = new URL(String(record?.link || '')).hostname.toLowerCase();
    return host === 'streamruby.com' || host.endsWith('.streamruby.com') ||
      host === 'nuvorel.top' || host.endsWith('.nuvorel.top') ||
      ['vidmoly.biz', 'vidmoly.me', 'vidmoly.to'].some(domain => host === domain || host.endsWith('.' + domain)) ||
      /^(?:vidara\.(?:to|so)|vidvara\.fit|vidaraa\.cc)$/.test(host) ||
      /\.(?:vidara\.(?:to|so)|vidvara\.fit|vidaraa\.cc)$/.test(host);
  } catch { return false; }
}

function mapVideaStreams(videoStreams, meta, language = '', sourceContext = null) {
  // Keep the first title line identical to catalog metadata so rankStreams can
  // match the episode; put SxxExx in the descriptive second line.
  const title = String(meta.hungarianTitle || meta.englishTitle || (meta.type === 'series' ? 'Sorozat' : 'Film'));
  const episodeTag = meta.type === 'series'
    ? 'S' + String(meta.season || 1).padStart(2, '0') +
      'E' + String(meta.episode || 1).padStart(2, '0')
    : '';
  const languageLabel = String(language || '').trim() || 'Nyelv nincs megadva';
  const seen = new Set();
  return (Array.isArray(videoStreams) ? videoStreams : []).flatMap(stream => {
    const url = String(stream?.url || '').trim();
    const height = Number(stream?.height || stream?.quality || 0);
    if (!url || !Number.isFinite(height) || height <= 0 || height > 1080 || seen.has(url)) return [];
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' ||
          !(parsed.hostname === 'videa.hu' || parsed.hostname.endsWith('.videa.hu')) ||
          !parsed.pathname.startsWith('/static/')) return [];
    } catch { return []; }
    seen.add(url);
    const quality = height >= 1080 ? '1080p' : height >= 720 ? '720p' : height + 'p';
    const languageKey = languageLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unknown';
    return [{
      name: '[HU] Sorozat.cc Videa ' + quality + ' • ' + languageLabel,
      title: title + (episodeTag ? '\n' + episodeTag + ' • ' : '\n') + '🇭🇺 Sorozat.cc • Videa.hu • ' + quality + ' • ' + languageLabel,
      url,
      quality,
      height,
      source: 'sorozatcc-videa',
      ...(sourceContext?.sourcePage ? { sourcePage: { ...sourceContext.sourcePage } } : stream.sourcePage ? { sourcePage: { ...stream.sourcePage } } : {}),
      embed: stream.embed || { provider: 'videa', title: String(stream.videoTitle || '') },
      yearVerified: true,
      behaviorHints: {
        notWebReady: false,
        bingeGroup: 'hu-sorozatcc-videa-' + height + '-' + languageKey
      }
    }];
  });
}

function buildStream(record, meta, resolvedSource, sourceContext = null) {
  const info = qualityInfo(record.quality);
  const title = meta.type === 'series'
    ? `${meta.hungarianTitle || meta.englishTitle} S${String(meta.season || 1).padStart(2, '0')}E${String(meta.episode || 1).padStart(2, '0')}`
    : (meta.hungarianTitle || meta.englishTitle);

  const host = (() => { try { return new URL(record.link).hostname; } catch { return 'Sorozat.cc'; } })();
  const language = String(record.language || '').trim() || 'Nyelv nincs megadva';
  const referer = (() => { try { return new URL(record.link).origin + '/'; } catch { return BASE_URL + '/'; } })();
  const proxyKind = resolvedSource?.proxyKind || '';
  const playbackUrl = proxyKind
    ? buildSorozatCcProxyUrl(meta.hostUrl, resolvedSource.url, proxyKind)
    : resolvedSource.url;
  if (!playbackUrl) return null;
  return {
    name: `[HU] Sorozat.cc ${host} ${info.quality} • ${language}`,
    title: `${title}\n🇭🇺 Sorozat.cc • ${record.quality || info.quality} • ${language}`,
    // Supported legacy providers keep their existing direct playback path.
    url: playbackUrl,
    quality: info.quality,
    height: info.height,
    source: 'sorozatcc',
    ...(sourceContext?.sourcePage ? { sourcePage: { ...sourceContext.sourcePage } } : {}),
    ...(String(record.embedTitle || record.videoTitle || '').trim() ? { embed: { provider: host, title: String(record.embedTitle || record.videoTitle).trim() } } : {}),
    yearVerified: true,
    behaviorHints: {
      notWebReady: true,
      bingeGroup: `hu-sorozatcc-${host}-${info.quality}`,
      proxyHeaders: {
        request: {
          Referer: referer,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36',
          ...(resolvedSource?.requestHeaders || {})
        }
      }
    }
  };
}

async function scrapeSorozatCC(meta) {
  const startedAt=Date.now();
  if (!meta || !['movie', 'series'].includes(meta.type)) return [];
  if (meta.type === 'series' && (!meta.season || !meta.episode)) return [];
  const vkDiagnostics = [];
  logSorozat('scrape_start',{type:meta.type,hungarianTitle:meta.hungarianTitle||'',englishTitle:meta.englishTitle||'',year:meta.year||null,season:meta.season||null,episode:meta.episode||null});
  const titleKey = [
    meta.type,
    normalizeTitle(meta.hungarianTitle || meta.englishTitle),
    String(meta.year || ''),
    String(meta.season || ''),
    String(meta.episode || '')
  ].join(':');
  try {
    const path = await findTitlePath(meta);
    if (!path) { logSorozat('scrape_no_title_path',{title:meta.hungarianTitle||meta.englishTitle,elapsedMs:Date.now()-startedAt}); return []; }
    logSorozat('scrape_title_path',{path});
    const searchTitles = [...new Set([meta.hungarianTitle, meta.englishTitle, ...(Array.isArray(meta.searchTitles) ? meta.searchTitles : [])].filter(Boolean).map(value => String(value).trim()).filter(Boolean))];
    const searchKey = (meta.type === 'series' ? 'series' : 'movie') + ':' + searchTitles.map(normalizeTitle).join('|') + ':' + String(meta.year || '');
    const cachedMatch = searchCache.get(searchKey);
    const rawCatalogTitle = String(cachedMatch?.title || meta.hungarianTitle || meta.englishTitle || '').trim();
    const catalogTitle = rawCatalogTitle.replace(/\s+(?:19|20)\d{2}(?:\s+\d+(?:\.\d+)?)?$/, '').trim() || rawCatalogTitle;
    let sourceContext = null;

    let records = [];
    let pageUrl = BASE_URL + path;

    if (meta.type === 'series') {
      const season = Number(meta.season) || 1;
      pageUrl = `${BASE_URL}${path.replace(/\/+$/, '')}/evad/${season}`;
      const session = await openLivewirePage(pageUrl, 'series.episode-links');
      if (!session) { logSorozat('episode_page_unavailable',{path}); return []; }

      const seriesId = Number(path.match(/^\/sorozat\/(\d+)/)?.[1]) || 0;
      const buttonPattern = /wire:click="getLinks\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)"/g;
      let episodeId = null;
      for (const match of session.html.matchAll(buttonPattern)) {
        if (Number(match[1]) === Number(meta.episode) && Number(match[3]) === seriesId) {
          episodeId = Number(match[2]);
          break;
        }
      }
      if (!episodeId || !seriesId) { logSorozat('episode_id_not_found',{seriesId,requestedEpisode:Number(meta.episode)}); return []; }
      logSorozat('episode_id_found',{seriesId,episodeId,episode:Number(meta.episode)});

      const selectedEpisodeRow = [...session.html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)]
        .map(match => match[0])
        .find(row => [...row.matchAll(/wire:click(?:\.[\w-]+)?=["']getLinks\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)["']/gi)]
          .some(match => Number(match[1]) === Number(meta.episode) &&
            Number(match[3]) === seriesId && Number(match[2]) === episodeId));
      const result = await callLivewire(session, {}, [{
        path: '',
        method: 'getLinks',
        params: [Number(meta.episode), episodeId, seriesId]
      }]);
      if (!result) { logSorozat('episode_links_livewire_empty',{episodeId,seriesId}); return []; }
      sourceContext = createSourcePageContext({
        sourceId: 'sorozatcc',
        url: pageUrl,
        title: catalogTitle,
        meta,
        pageLoaded: true,
        titleMatched: true,
        season,
        episode: Number(meta.episode),
        seasonMatched: Boolean(seriesId && episodeId),
        episodeMatched: Boolean(seriesId && episodeId)
      });

      const allRecords = collectLinkRecords(result.data.links);
      // Do not filter by dub/subtitle language. Keep only the still-supported
      // legacy hosts here; VOE, Dood/Playmogo, Videzz, Mega, Indavideo, D.Tube and VK
      // are intentionally not resolved by this server-side path.
      records = allRecords.filter(isSupportedLegacySorozatRecord);

      const playbackActions = selectedEpisodeRow
        ? [...selectedEpisodeRow.matchAll(/wire:click(?:\.[\w-]+)?=["']setIframeUrl\(\s*(\d+)\s*,\s*(\d+)\s*\)["']/gi)]
        : [];
      const episodeTitle = String(meta.hungarianTitle || meta.englishTitle || 'Sorozat') +
        ' S' + String(meta.season || 1).padStart(2, '0') +
        'E' + String(meta.episode || 1).padStart(2, '0');
      const playbackStreams = [];
      const seenPlaybackUrls = new Set();

      for (const action of playbackActions) {
        const params = action.slice(1).map(Number);
        const playbackResult = await callLivewire(session, {}, [{
          path: '',
          method: 'setIframeUrl',
          params
        }]);
        const playerUrl = String(playbackResult?.data?.iframeVideo || '').trim();
        if (isVkPlayerUrl(playerUrl)) {
          const vkResolved = await resolveVkPlayerPage(playerUrl, vkDiagnostics);
          const vkStream = mapVkStream(vkResolved, meta, sourceContext);
          if (vkStream && !seenPlaybackUrls.has(vkStream.url)) {
            seenPlaybackUrls.add(vkStream.url);
            playbackStreams.push(vkStream);
          }
          logSorozat('vk_playback_resolved', {
            episodeId,
            embedId: params[1],
            playerHost: 'vk.com',
            resolved: Boolean(vkStream),
            quality: vkStream?.quality || '',
            streamHost: (() => { try { return new URL(vkStream?.url || '').hostname.toLowerCase(); } catch { return ''; } })(),
            reason: vkDiagnostics.slice(-1)[0]?.reason || ''
          });
          continue;
        }
        if (!/^https:\/\/(?:www\.)?videa\.hu\/player\?/i.test(playerUrl)) continue;

        const extracted = await extractVideaStreams(playerUrl, { ...sourceContext, sourceId: 'sorozatcc', clientIp: meta.clientIp || null });
        const actionLanguage = [
          playbackResult?.data?.language,
          playbackResult?.data?.embedLanguage,
          playbackResult?.data?.videoLanguage,
          playbackResult?.data?.embedVideoName,
          extracted[0]?.videoTitle
        ].map(value => String(value || '').trim()).find(value =>
          /magyar.*(?:szinkron|felirat)|(?:szinkron|felirat).*magyar/i.test(value)
        ) || 'Nyelv nincs megadva';
        const mapped = mapVideaStreams(extracted, meta, actionLanguage, sourceContext);
        for (const stream of mapped) {
          if (seenPlaybackUrls.has(stream.url)) continue;
          seenPlaybackUrls.add(stream.url);
          playbackStreams.push(stream);
        }
        logSorozat('videa_playback_resolved', {
          episodeId,
          embedId: params[1],
          playerHost: 'videa.hu',
          extractedCount: extracted.length,
          streamCount: mapped.length,
          videaTitle: String(extracted[0]?.videoTitle || '').slice(0, 180),
          language: actionLanguage
        });
      }

      logSorozat('episode_links_collected', {
        total: allRecords.length,
        supportedLegacy: records.length,
        videoaStreams: playbackStreams.length,
        hosts: allRecords.map(item => {
          try { return new URL(item.link).hostname.toLowerCase(); } catch { return 'invalid'; }
        }),
        languages: [...new Set(allRecords.map(item => String(item.language || '')))].slice(0, 12)
      });
      records.push(...playbackStreams.map(stream => ({
        link: stream.url,
        language: stream.title.split(' • ').slice(-1)[0],
        quality: stream.quality,
        resolvedVideaStream: stream
      })));
    } else {
      const session = await openLivewirePage(pageUrl, 'movies.movie-links');
      if (!session) return [];
      const result = await callLivewire(session, {}, [{
        path: '',
        method: 'getLinks',
        params: []
      }]);
      if (!result) return [];
      sourceContext = createSourcePageContext({
        sourceId: 'sorozatcc',
        url: pageUrl,
        title: catalogTitle,
        meta,
        pageLoaded: true,
        titleMatched: true,
        yearMatched: !meta.year || rawCatalogTitle.includes(String(meta.year))
      });
      records = extractMovieRows(result.html);
      records = records.filter(isSupportedLegacySorozatRecord);
    }

    const uniqueRecords = [];
    const seen = new Set();
    for (const record of records) {
      const key = String(record.link || '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      uniqueRecords.push(record);
    }

    lastSorozatCcDebug = {
      title: meta.hungarianTitle || meta.englishTitle || '',
      season: meta.season || null,
      episode: meta.episode || null,
      collectedCount: records.length,
      uniqueCount: uniqueRecords.length,
      vkDiagnostics,
      records: uniqueRecords.slice(0, 40).map(record => {
        let hostname = '';
        try { hostname = new URL(record.link).hostname.toLowerCase(); } catch {}
        return { hostname, storage: String(record.storage || ''), language: String(record.language || ''), quality: String(record.quality || '') };
      })
    };

    globalThis.__sorozatResolverDebug = [];
    logSorozat('resolve_start', {
      recordCount: uniqueRecords.length,
      sources: uniqueRecords.map(record => ({
        host: (() => { try { return new URL(record.link).hostname; } catch { return 'invalid'; } })(),
        url: safeSourceUrl(record.link)
      })),
      elapsedMs: Date.now() - startedAt
    });
    const resolved = await Promise.allSettled(uniqueRecords.slice(0, 40).map(async record => {
      if (record.resolvedVideaStream) return record.resolvedVideaStream;
      const host=(()=>{try{return new URL(record.link).hostname}catch{return 'invalid'}})(); const t=Date.now();
      const resolvedSource = await resolveSourceUrl(record);
      logSorozat('resolve_record',{host,resolved:Boolean(resolvedSource?.url),kind:resolvedSource?.proxyKind||'direct',elapsedMs:Date.now()-t});
      return resolvedSource?.url ? buildStream({ ...record, quality: resolvedSource.quality || record.quality }, meta, resolvedSource, sourceContext) : null;
    }));

    const streams = resolved
      .filter(item => item.status === 'fulfilled' && item.value)
      .map(item => item.value);

    if (lastSorozatCcDebug) {
      lastSorozatCcDebug.resolvedCount = streams.length;
      lastSorozatCcDebug.streams = streams.map(stream => stream.name);
      lastSorozatCcDebug.resolverDiagnostics = globalThis.__sorozatResolverDebug || [];
      lastSorozatCcDebug.vidara = lastVidaraDebug;
    }

    logSorozat('scrape_complete',{streamCount:streams.length,elapsedMs:Date.now()-startedAt});
    return streams;
  } catch (error) { logSorozat('scrape_exception',{message:String(error?.message||error),elapsedMs:Date.now()-startedAt}); return []; }
}


async function scrapeSorozatCCEmbeds(meta) {
  if (!meta || !['movie', 'series'].includes(meta.type)) return [];
  if (meta.type === 'series' && (!meta.season || !meta.episode)) return [];

  const path = await findTitlePath(meta);
  if (!path) return [];

  let records = [];
  let pageUrl = BASE_URL + path;
  if (meta.type === 'series') {
    const season = Number(meta.season) || 1;
    pageUrl = BASE_URL + path.replace(/\/+$/, '') + '/evad/' + season;
    const session = await openLivewirePage(pageUrl, 'series.episode-links');
    if (!session) return [];

    const seriesId = Number(path.match(/^\/sorozat\/(\d+)/)?.[1]) || 0;
    const buttonPattern = /wire:click="getLinks\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)"/g;
    let episodeId = null;
    for (const match of session.html.matchAll(buttonPattern)) {
      if (Number(match[1]) === Number(meta.episode) && Number(match[3]) === seriesId) {
        episodeId = Number(match[2]);
        break;
      }
    }
    if (!episodeId || !seriesId) return [];

    const result = await callLivewire(session, {}, [{
      path: '',
      method: 'getLinks',
      params: [Number(meta.episode), episodeId, seriesId]
    }]);
    if (!result) return [];
    records = collectLinkRecords(result.data.links).filter(item => isHungarianDub(item.language));
  } else {
    const session = await openLivewirePage(pageUrl, 'movies.movie-links');
    if (!session) return [];
    const result = await callLivewire(session, {}, [{
      path: '',
      method: 'getLinks',
      params: []
    }]);
    if (!result) return [];
    records = extractMovieRows(result.html);
  }

  const seen = new Set();
  return records.filter(record => {
    const link = String(record.link || '').trim();
    if (!link || seen.has(link)) return false;
    seen.add(link);
    try {
      const host = new URL(link).hostname.toLowerCase();
      return host === 'streamruby.com' || host.endsWith('.streamruby.com');
    } catch {
      return false;
    }
  }).map(record => ({
    embedUrl: String(record.link).trim(),
    quality: String(record.quality || ''),
    language: String(record.language || 'Magyar szinkron'),
    storage: String(record.storage || '')
  }));
}



module.exports = {
  scrapeSorozatCC,
  scrapeSorozatCCEmbeds,
  findTitlePath,
  resolveSourceUrl,
  isVkPlayerUrl,
  extractVkMediaCandidates,
  extractVkApiCandidates,
  summarizeVkAudioMetadata,
  summarizeVkPlayerScripts,
  summarizeVkPlayerScriptText,
  resolveVkPlayerPage,
  mapVkStream,
  getLastSorozatCcDebug,
  getLastVidaraDebug: () => lastVidaraDebug,
  decodeVoePayload,
  extractDoodPassPath,
  isHungarianDub,
  mapVideaStreams,
  isSupportedLegacySorozatRecord,
  extractSearchResults,
  isExactTitleResult
};

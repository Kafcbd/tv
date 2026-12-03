/**
 * Hungarian Subtitles Provider (OpenSubtitles v3 + TheSubtitleDB + OpenSubtitles v1 + TMDB->IMDb Bridge)
 * Returns direct UTF-8 .srt subtitle URLs with zero proxying.
 */

const TMDB_API_KEY = process.env.TMDB_API_KEY || 'ffe7ef8916c61835264d2df68276ddc2';
const SUBTITLES_CACHE = new Map();
const IMDB_FROM_TMDB_CACHE = new Map();
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const EMPTY_CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 150;

function setBoundedCache(map, key, val) {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, val);
}

/**
 * Resolves a `tmdb:<id>` (optional `:season:episode`) identifier into an IMDb `tt...` identifier.
 */
async function resolveImdbIdForSubtitles(type, rawId) {
  const clean = String(rawId || '').trim();
  if (clean.startsWith('tt')) return clean;
  if (!clean.startsWith('tmdb:')) return null;

  const parts = clean.split(':');
  const tmdbNum = parts[1];
  if (!tmdbNum || !/^\d+$/.test(tmdbNum)) return null;

  const suffix = parts.length >= 4 ? `:${parts[2]}:${parts[3]}` : '';
  const mapKey = `${type}:${tmdbNum}`;
  let imdbBase = IMDB_FROM_TMDB_CACHE.get(mapKey);

  if (!imdbBase) {
    const kind = type === 'series' ? 'tv' : 'movie';
    try {
      const url = `https://api.themoviedb.org/3/${kind}/${tmdbNum}/external_ids?api_key=${TMDB_API_KEY}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        const data = await res.json();
        if (data?.imdb_id && String(data.imdb_id).startsWith('tt')) {
          imdbBase = String(data.imdb_id);
          setBoundedCache(IMDB_FROM_TMDB_CACHE, mapKey, imdbBase);
        }
      }
    } catch {}
  }

  return imdbBase ? `${imdbBase}${suffix}` : null;
}

function isHungarianLang(rawLang) {
  const lang = String(rawLang || '').toLowerCase().trim();
  return lang === 'hun' || lang === 'hu' || lang === 'hungarian' || lang === 'magyar';
}

async function fetchProviderSubtitles(providerName, url, timeoutMs = 4500) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return [];
    const data = await res.json();
    const rawList = Array.isArray(data?.subtitles) ? data.subtitles : [];
    const results = [];

    for (const s of rawList) {
      if (!s || !s.url) continue;
      if (!isHungarianLang(s.lang)) continue;
      const release = s.movieReleaseName || s.subtitleFileName || s.title || 'Magyar felirat';
      results.push({
        id: String(s.id || `${providerName.toLowerCase()}-${results.length + 1}`),
        url: String(s.url),
        lang: 'hun',
        SubEncoding: s.SubEncoding || 'UTF-8',
        movieReleaseName: `[${providerName}] ${release}`
      });
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Fetches Hungarian subtitles (`lang === 'hun'`) from multiple public Stremio subtitle providers.
 * @param {string} type 'movie' or 'series'
 * @param {string} rawId IMDb (`tt...` or `tt...:S:E`) or TMDB (`tmdb:...`) ID (optionally followed by `/extraParams`)
 * @returns {Promise<Array>} Normalized Hungarian subtitle objects
 */
async function getSubtitles(type, rawId) {
  let decoded = String(rawId || '').replace(/\.json$/i, '').trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {}
  if (!decoded) return [];

  // Strip optional Stremio extra path segment (e.g. /videoHash=...&filename=...) so it does not corrupt the ID
  const [cleanId] = decoded.split('/');
  if (!cleanId) return [];

  const stremioType = type === 'series' ? 'series' : 'movie';
  const cacheKey = `${stremioType}:${cleanId}`;
  const cached = SUBTITLES_CACHE.get(cacheKey);
  if (cached) {
    const ttl = cached.subtitles.length > 0 ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS;
    if (Date.now() - cached.ts < ttl) {
      return cached.subtitles;
    }
  }

  const targetId = await resolveImdbIdForSubtitles(stremioType, cleanId);
  if (!targetId || !targetId.startsWith('tt')) {
    return [];
  }

  const encodedTarget = encodeURIComponent(targetId);
  const providers = [
    {
      name: 'OSv3',
      url: `https://opensubtitles-v3.strem.io/subtitles/${stremioType}/${encodedTarget}.json`
    },
    {
      name: 'TSDB',
      url: `https://api.thesubtitledb.org/integrations/stremio/subtitles/${stremioType}/${encodedTarget}.json`
    },
    {
      name: 'OS',
      url: `https://opensubtitles.strem.io/stremio/v1/subtitles/${stremioType}/${encodedTarget}.json`
    }
  ];

  const settled = await Promise.allSettled(
    providers.map(p => fetchProviderSubtitles(p.name, p.url, 4500))
  );

  const seenUrls = new Set();
  const hunSubtitles = [];

  for (const res of settled) {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value)) continue;
    for (const sub of res.value) {
      if (!sub.url || seenUrls.has(sub.url)) continue;
      seenUrls.add(sub.url);
      hunSubtitles.push(sub);
    }
  }

  setBoundedCache(SUBTITLES_CACHE, cacheKey, { ts: Date.now(), subtitles: hunSubtitles });
  return hunSubtitles;
}

module.exports = { getSubtitles };
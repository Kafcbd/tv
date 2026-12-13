/**
 * OniAnime.hu scraper
 * Login-based session → public catalog/episodes → authenticated /parts stream API.
 *
 * Env (required for streams):
 *   ONIANIME_USER
 *   ONIANIME_PASS
 *
 * Streams are direct MP4 URLs from Indavideo (server=karks) and Videa (server=truecel).
 */

const { isTitleMatch } = require('./videa');
const { createSourcePageContext } = require('../matching/source-page');

const BASE = 'https://onianime.hu';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const SERVERS = [
  { id: 'karks', label: 'Indavideo' },
  { id: 'truecel', label: 'Videa' }
];

const TYPES = ['sub', 'dub'];

/** @type {{ cookie: string, expiresAt: number } | null} */
let sessionCache = null;
const SESSION_TTL_MS = 6 * 60 * 60 * 1000; // 6h soft TTL; 401 forces re-login

const catalogCache = { data: null, ts: 0 };
const CATALOG_TTL_MS = 30 * 60 * 1000;

function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCredentials() {
  const username = String(process.env.ONIANIME_USER || '').trim();
  const password = String(process.env.ONIANIME_PASS || '').trim();
  return { username, password };
}

function extractCookie(res) {
  // Node fetch / undici may expose getSetCookie()
  const list =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [];
  if (list && list.length) {
    return list
      .map((c) => c.split(';')[0].trim())
      .filter(Boolean)
      .join('; ');
  }
  const raw = res.headers.get('set-cookie');
  if (!raw) return '';
  // Single header or comma-joined
  return raw
    .split(/,(?=\s*[^;=]+=[^;]+)/)
    .map((c) => c.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

async function login(force = false) {
  if (!force && sessionCache && sessionCache.expiresAt > Date.now()) {
    return sessionCache.cookie;
  }

  const { username, password } = getCredentials();
  if (!username || !password) {
    return null;
  }

  const res = await fetch(`${BASE}/api/users/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': UA
    },
    body: JSON.stringify({ username, password }),
    signal: AbortSignal.timeout(10000)
  });

  if (!res.ok) {
    sessionCache = null;
    return null;
  }

  const cookie = extractCookie(res);
  if (!cookie) {
    sessionCache = null;
    return null;
  }

  sessionCache = {
    cookie,
    expiresAt: Date.now() + SESSION_TTL_MS
  };
  return cookie;
}

async function apiGet(path, cookie, retried = false) {
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.8',
        'User-Agent': UA,
        Referer: `${BASE}/`,
        Origin: BASE,
        ...(cookie ? { Cookie: cookie } : {})
      },
      signal: AbortSignal.timeout(15000)
    });

    if (res.status === 401 && !retried) {
      const fresh = await login(true);
      if (!fresh) return null;
      return apiGet(path, fresh, true);
    }
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    console.warn(`[OniAnime] API request failed (${path}):`, error?.message || error);
    return null;
  }
}

// Accept the public API's top-level array and common wrapped list responses.
function extractAnimeList(payload, depth = 0) {
  if (Array.isArray(payload)) return payload.filter(item => item && typeof item === 'object');
  if (!payload || typeof payload !== 'object' || depth > 3) return [];
  for (const key of ['animes', 'items', 'results', 'data', 'catalog']) {
    if (payload[key] != null) {
      const list = extractAnimeList(payload[key], depth + 1);
      if (list.length) return list;
    }
  }
  return [];
}

async function getCatalogDiagnostics() {
  try {
    const res = await fetch(`${BASE}/api/catalog`, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.8',
        'User-Agent': UA,
        Referer: `${BASE}/`,
        Origin: BASE
      },
      signal: AbortSignal.timeout(15000)
    });
    const contentType = res.headers.get('content-type') || '';
    const body = await res.text();
    let payload = null;
    try { payload = JSON.parse(body); } catch {}
    return {
      ok: res.ok,
      status: res.status,
      contentType,
      bodyLength: body.length,
      topLevelKeys: payload && !Array.isArray(payload) && typeof payload === 'object' ? Object.keys(payload).slice(0, 12) : [],
      animeCount: extractAnimeList(payload).length,
      bodyPreview: payload ? undefined : body.slice(0, 180)
    };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

async function getCatalog() {
  if (catalogCache.data && Date.now() - catalogCache.ts < CATALOG_TTL_MS) {
    return catalogCache.data;
  }
  // Public featured catalog; no account credentials are needed.
  const data = await apiGet('/api/catalog', null);
  const animes = extractAnimeList(data);
  if (animes.length) {
    catalogCache.data = animes;
    catalogCache.ts = Date.now();
  } else {
    console.warn('[OniAnime] Public catalog returned no anime entries.');
  }
  return animes;
}

/** Server-side catalog search — full library is not in the base /api/catalog list */
async function searchCatalogApi(query) {
  const q = String(query || '').trim();
  if (!q || q.length < 2) return [];
  const data = await apiGet(`/api/catalog?search=${encodeURIComponent(q)}`, null);
  return extractAnimeList(data);
}

function scoreAnimeMatch(anime, titles, year, anilistId) {
  const aAnilist = String(anime.anilist || anime.anilist_id || '').replace(/\D/g, '');
  if (anilistId && aAnilist && aAnilist === String(anilistId).replace(/\D/g, '')) {
    return 1000;
  }

  const candidates = [
    anime.eng_name,
    anime.name,
    anime.synonyms
  ]
    .filter(Boolean)
    .join(' ')
    .split(/[,;/|]/)
    .map((s) => String(s).trim())
    .filter((s) => normalize(s).length >= 2);

  let best = 0;
  for (const title of titles) {
    if (!title) continue;
    const matched = candidates.some(candidate =>
      isTitleMatch(title, candidate, year, true)
    );
    if (matched) best = Math.max(best, 200);
  }

  if (year && anime.created_at) {
    const y = parseInt(String(anime.created_at).slice(0, 4), 10);
    if (!Number.isNaN(y) && Math.abs(y - year) <= 1) best += 15;
  }

  return best;
}
async function findAnime(meta) {
  const titles = [
    meta.englishTitle,
    meta.hungarianTitle,
    meta.title,
    meta.name
  ].filter(Boolean);

  const year = meta.year ? parseInt(meta.year, 10) : null;
  const anilistId =
    meta.anilistId ||
    meta.anilist ||
    (meta.ids && (meta.ids.anilist || meta.ids.al));

  // Merge featured catalog + search hits (base /api/catalog is only ~20–30 titles)
  const byId = new Map();
  const addAll = (list) => {
    for (const a of list || []) {
      if (a && a.id != null && !byId.has(a.id)) byId.set(a.id, a);
    }
  };
  addAll(await getCatalog());
  for (const t of titles.slice(0, 4)) {
    const cleaned = String(t)
      .replace(/[’‘]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 2) continue;
    addAll(await searchCatalogApi(cleaned));
    // Also try without apostrophes / "season N"
    const loose = cleaned
      .replace(/['']/g, '')
      .replace(/\s+season\s+\d+/i, '')
      .trim();
    if (loose !== cleaned && loose.length >= 2) {
      addAll(await searchCatalogApi(loose));
    }
  }

  const animes = [...byId.values()];
  if (!animes.length) return null;

  let best = null;
  let bestScore = 0;
  for (const a of animes) {
    const sc = scoreAnimeMatch(a, titles, year, anilistId);
    // Prefer non-sequel when query has no "season 2/3"
    const titleBlob = titles.join(' ').toLowerCase();
    const nameBlob = `${a.eng_name || ''} ${a.name || ''}`.toLowerCase();
    if (
      !/season\s*[2-9]|[2-9](nd|rd|th)\s*season/i.test(titleBlob) &&
      /season\s*[2-9]|[2-9](nd|rd|th)\s*season/i.test(nameBlob)
    ) {
      // slight penalty for higher seasons when user didn't ask for them
    } else if (
      /season\s*[2-9]/i.test(titleBlob) &&
      /season\s*[2-9]/i.test(nameBlob)
    ) {
      // ok
    }
    if (sc > bestScore) {
      bestScore = sc;
      best = a;
    }
  }

  // Prefer exact-ish S1 when multiple seasons match equally-ish
  if (best && bestScore >= 80) {
    const titleBlob = titles.join(' ').toLowerCase();
    if (!/season\s*[2-9]/i.test(titleBlob)) {
      const s1 = animes.find((a) => {
        const n = `${a.eng_name || ''} ${a.name || ''}`;
        return (
          scoreAnimeMatch(a, titles, year, anilistId) >= 100 &&
          !/season\s*[2-9]|[2-9](nd|rd|th)\s*season/i.test(n)
        );
      });
      if (s1) best = s1;
    }
  }

  if (!best || bestScore < 80) return null;
  return best;
}

/**
 * Absolute episode number for continuous series (e.g. Black Clover).
 * If the site uses continuous numbering, season>1 maps via runtime estimate only
 * when episode is already absolute; prefer meta.episode as site episode index.
 */
function resolveEpisodeNumber(meta) {
  const ep = meta.episode != null ? parseInt(meta.episode, 10) : null;
  if (ep == null || isNaN(ep)) return null;
  // OniAnime episode lists are continuous absolute numbers for most long series.
  // When season is provided and > 1, still use absolute episode if caller passes it;
  // Stremio usually sends season+episode — we keep episode as-is and also try
  // a simple offset only if needed later. Primary: episode field.
  return ep;
}

async function fetchParts(slug, episode, type, server, cookie) {
  const path =
    `/api/anime/${encodeURIComponent(slug)}/parts` +
    `?episode=${encodeURIComponent(episode)}` +
    `&type=${encodeURIComponent(type)}` +
    `&server=${encodeURIComponent(server)}`;
  return apiGet(path, cookie);
}

/**
 * Main scraper entry — same contract as other nuvio scrapers.
 * @param {object} meta
 * @returns {Promise<object[]>}
 */
async function scrapeOnianime(meta) {
  const streams = [];
  if (!meta) return streams;

  // Movies: site is anime-series oriented; still allow if episode missing (treat as ep 1)
  const isSeries = meta.type === 'series' || meta.season || meta.episode;
  const episode = resolveEpisodeNumber(meta) || (isSeries ? null : 1);
  if (episode == null) return streams;

  const cookie = await login(false);
  if (!cookie) {
    // No credentials or login failed — cannot fetch streams
    return streams;
  }

  const anime = await findAnime(meta);
  if (!anime || !anime.slug) return streams;

  const slug = anime.slug;
  const titleLabel = anime.eng_name || anime.name || slug;
  const catalogUrl = String(anime.url || anime.permalink || `${BASE}/anime/${encodeURIComponent(slug)}`);

  // Prefer sub, then dub; both servers
  const tasks = [];
  for (const type of TYPES) {
    for (const server of SERVERS) {
      tasks.push(
        fetchParts(slug, episode, type, server.id, cookie).then((data) => ({
          data,
          type,
          server
        }))
      );
    }
  }

  const results = await Promise.all(tasks);
  const seenUrls = new Set();

  for (const { data, type, server } of results) {
    const sources = data?.sources;
    if (!Array.isArray(sources) || !sources.length) continue;

    for (const src of sources) {
      const url = src?.src || src?.url;
      if (!url || typeof url !== 'string' || seenUrls.has(url)) continue;
      seenUrls.add(url);

      const label = String(src.label || '').toLowerCase();
      let height = 0;
      const m = label.match(/(\d{3,4})\s*p/);
      if (m) height = parseInt(m[1], 10);
      if (!height) {
        const um = url.match(/(?:\/|_)(\d{3,4})p(?:\/|_|\.|\?)/i) || url.match(/[._-](\d{3,4})[._-]/);
        if (um) height = parseInt(um[1], 10);
      }
      if (!height) height = 720;

      const quality =
        height >= 1080 ? '1080p' : height >= 720 ? '720p' : height >= 480 ? '480p' : '360p';
      const qualLabel =
        height >= 1080 ? '1080p FHD' : height >= 720 ? '720p HD' : `${height}p`;
      const typeLabel = type === 'dub' ? 'Dub' : 'Felirat';

      const episodeTitle = String(
        data?.episodeTitle || data?.episode?.title || data?.part?.title || ''
      ).trim();
      const embedTitle = String(
        src?.embed?.title || src?.embedTitle || src?.videoTitle || data?.embedTitle || data?.videoTitle || ''
      ).trim();
      const seasonValue = data?.seasonNumber ?? data?.season_number ?? data?.season?.number ?? data?.season ?? anime.seasonNumber ?? anime.season_number ?? anime.season?.number ?? anime.season;
      // OniAnime's parts API is episode-indexed; when it exposes no season field, only S1 is safely inferable.
      const seasonMatched = !meta.season || (seasonValue != null ? Number(seasonValue) === Number(meta.season) : Number(meta.season) === 1);
      const sourceContext = createSourcePageContext({
        sourceId: 'onianime',
        url: catalogUrl,
        title: episodeTitle ? `${titleLabel} — ${episodeTitle}` : titleLabel,
        episodeTitle,
        meta,
        pageLoaded: true,
        titleMatched: true,
        season: meta.season,
        episode,
        seasonMatched,
        episodeMatched: true
      });

      streams.push({
        name: `[HU] OniAnime ${qualLabel}`,
        title:
          `${titleLabel}${episodeTitle ? ' — ' + episodeTitle : ' — E' + episode} (${typeLabel})\\n` +
          `🇯🇵 OniAnime • ${server.label} • ${qualLabel}`,
        sourcePage: sourceContext.sourcePage,
        embed: { provider: server.label.toLowerCase(), title: embedTitle },
        url,
        quality,
        height,
        source: 'onianime',
        behaviorHints: {
          bingeGroup: `hu-onianime-${server.id}-${type}-${qualLabel}`
        }
      });
    }
  }

  // Prefer higher quality first
  streams.sort((a, b) => (b.height || 0) - (a.height || 0));
  return streams;
}

/**
 * Build a Stremio/Nuvio catalog meta preview from an OniAnime anime object.
 * Uses title: IDs so existing getMediaMeta + scrapeOnianime work without extra prefixes.
 */
function animeToMeta(anime, { episode = null, descriptionSuffix = '' } = {}) {
  if (!anime) return null;
  const name = anime.eng_name || anime.name || anime.slug || 'Anime';
  const titleId = `title:${encodeURIComponent(name).replace(/%20/g, '+')}`;
  let id = titleId;
  if (episode != null && !isNaN(parseInt(episode, 10))) {
    id = `${titleId}:1:${parseInt(episode, 10)}`;
  }

  const progress = anime.progress;
  const part = progress && progress.part != null ? parseInt(progress.part, 10) : null;
  const descParts = [];
  if (anime.description) descParts.push(String(anime.description).slice(0, 280));
  if (part) descParts.push(`Folytatás: ${part}. rész`);
  if (descriptionSuffix) descParts.push(descriptionSuffix);

  const meta = {
    id,
    name,
    type: 'series',
    poster: anime.image || anime.poster || null,
    background: anime.image || null,
    description: descParts.filter(Boolean).join('\n\n') || undefined,
    releaseInfo: anime.release_year
      ? String(anime.release_year)
      : anime.status || 'Anime',
    genres: Array.isArray(anime.tags) ? anime.tags : undefined,
    posterShape: 'poster'
  };

  if (part && !episode) {
    meta.behaviorHints = {
      defaultVideoId: `${titleId}:1:${part}`
    };
  } else if (episode != null) {
    meta.behaviorHints = {
      defaultVideoId: id
    };
  }

  return meta;
}

/** Continue watching (logged-in): /api/continue */
async function fetchContinueCatalog() {
  const cookie = await login(false);
  if (!cookie) return [];
  const data = await apiGet('/api/continue', cookie);
  const list = Array.isArray(data) ? data : [];
  return list
    .map((a) =>
      animeToMeta(a, {
        episode: a.progress && a.progress.part,
        descriptionSuffix: '📺 OniAnime – folytatás'
      })
    )
    .filter(Boolean);
}

/** Watch history (logged-in): /api/users/me/history */
async function fetchHistoryCatalog() {
  const cookie = await login(false);
  if (!cookie) return [];
  const data = await apiGet('/api/users/me/history', cookie);
  const items = data?.items || (Array.isArray(data) ? data : []);
  return items
    .map((a) => animeToMeta(a, { descriptionSuffix: '📜 OniAnime – korábban nézett' }))
    .filter(Boolean);
}

/** Favourites (logged-in): ids → /api/anime/{id} */
async function fetchFavouritesCatalog() {
  const cookie = await login(false);
  if (!cookie) return [];
  const data = await apiGet('/api/users/me/favourites', cookie);
  const ids = data?.ids || [];
  if (!ids.length) return [];
  const metas = await Promise.all(
    ids.slice(0, 30).map(async (id) => {
      const anime = await apiGet(`/api/anime/${id}`, cookie);
      return animeToMeta(anime, { descriptionSuffix: '⭐ OniAnime – kedvenc' });
    })
  );
  return metas.filter(Boolean);
}

/** Popular from public catalog, sorted by watched count */
async function fetchPopularCatalog(limit = 40) {
  const animes = await getCatalog();
  const sorted = [...animes].sort(
    (a, b) => (b.watched || 0) - (a.watched || 0)
  );
  return sorted
    .slice(0, limit)
    .map((a) => animeToMeta(a, { descriptionSuffix: '🔥 OniAnime – népszerű' }))
    .filter(Boolean);
}

/**
 * Router for OniAnime catalog shelves (used from searchCatalog / fetchCatalogItems).
 */
async function fetchOnianimeCatalogItems(catalogId, { search = '' } = {}) {
  const q = String(search || '').trim().toLowerCase();
  let items = [];
  switch (catalogId) {
    case 'hu-onianime-continue':
      items = await fetchContinueCatalog();
      break;
    case 'hu-onianime-history':
      items = await fetchHistoryCatalog();
      break;
    case 'hu-onianime-favourites':
      items = await fetchFavouritesCatalog();
      break;
    case 'hu-onianime-popular':
      items = await fetchPopularCatalog(50);
      break;
    default:
      items = [];
  }
  if (!q) return items;
  return items.filter(
    (m) =>
      normalize(m.name).includes(normalize(q)) ||
      normalize(m.description || '').includes(normalize(q))
  );
}

module.exports = {
  scrapeOnianime,
  login,
  findAnime,
  getCatalog,
  getCatalogDiagnostics,
  fetchParts,
  animeToMeta,
  fetchContinueCatalog,
  fetchHistoryCatalog,
  fetchFavouritesCatalog,
  fetchPopularCatalog,
  fetchOnianimeCatalogItems
};

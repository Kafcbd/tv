/**
 * Dinamikus katalógus-réteg TMDB discover alapján.
 *
 * A korábbi VERIFIED_*_POOL tömbök helyett ez a modul naponta (vagy óránként)
 * változó, TMDB-ből származó listát ad, IMDb ID-re feloldva, hogy a scraperek
 * és a Nuvio meta minden elemet kezelni tudjon.
 *
 * Rétegek:
 *   1. memória cache (12 óra)
 *   2. lemez-snapshot (src/data/dynamic_catalogs.json), amit egy cron tölt fel
 *   3. élő TMDB lekérés (hideg indításnál vagy ha nincs snapshot)
 *
 * Használat:
 *   const { getDynamicPool } = require('./catalogs/dynamic');
 *   const items = await getDynamicPool('popular-movies');
 */

const fs = require('fs');
const path = require('path');

const TMDB_API_KEY = process.env.TMDB_API_KEY || 'ffe7ef8916c61835264d2df68276ddc2';
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const SNAPSHOT_PATH = path.join(__dirname, '..', 'data', 'dynamic_catalogs.json');

const MEMORY_TTL_MS = Number(process.env.CATALOG_TTL_MS || 12 * 60 * 60 * 1000);
const FETCH_TIMEOUT_MS = Number(process.env.CATALOG_FETCH_TIMEOUT_MS || 4500);
const IMDB_CONCURRENCY = 6;

/**
 * Rétegdefiníciók. A `params` a TMDB /discover végpont paraméterei,
 * a `pages` pedig azt szabja meg, hány oldalt olvasunk össze.
 */
const SHELVES = {
  'popular-movies': {
    type: 'movie',
    endpoint: 'discover/movie',
    pages: 3,
    params: {
      sort_by: 'popularity.desc',
      'vote_count.gte': 60,
      'vote_average.gte': 5.5,
      include_adult: false,
      with_original_language: undefined
    },
    windowDays: 3 * 365
  },
  'popular-series': {
    type: 'series',
    endpoint: 'discover/tv',
    pages: 3,
    params: {
      sort_by: 'popularity.desc',
      'vote_count.gte': 30,
      'vote_average.gte': 5.5,
      include_adult: false
    },
    windowDays: 5 * 365
  },
  'hungarian-movies': {
    type: 'movie',
    endpoint: 'discover/movie',
    pages: 3,
    params: {
      with_original_language: 'hu',
      sort_by: 'popularity.desc',
      'vote_count.gte': 2,
      include_adult: false
    }
  },
  'hungarian-series': {
    type: 'series',
    endpoint: 'discover/tv',
    pages: 2,
    params: {
      with_original_language: 'hu',
      sort_by: 'popularity.desc',
      include_adult: false
    }
  },
  'new-movies': {
    type: 'movie',
    endpoint: 'discover/movie',
    pages: 2,
    params: {
      sort_by: 'popularity.desc',
      'vote_count.gte': 5,
      include_adult: false
    },
    windowDays: 45
  },
  'new-series': {
    type: 'series',
    endpoint: 'discover/tv',
    pages: 2,
    params: {
      sort_by: 'popularity.desc',
      'vote_count.gte': 3,
      include_adult: false
    },
    windowDays: 60
  }
};

/* ------------------------------- cache --------------------------------- */

const memoryCache = new Map(); // shelfId -> { ts, items }
let snapshotCache = null;
let snapshotMtime = 0;

/** Determinisztikus napi seed: minden nap 00:00 UTC-kor vált. */
function dailySeed(date = new Date()) {
  const utc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return Math.floor(utc / 86400000);
}

/** Determinisztikus heti seed (hétfő 00:00 UTC). */
function weeklySeed(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return d.getUTCFullYear() * 53 + Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

/** Stabil, seed-alapú keverés – minden kliens ugyanazt a sorrendet látja. */
function seededShuffle(items, seed, shelfId = '') {
  if (!Array.isArray(items) || items.length < 3) return items;
  let hash = seed >>> 0;
  for (let i = 0; i < shelfId.length; i += 1) {
    hash = ((hash * 31) + shelfId.charCodeAt(i)) >>> 0;
  }
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    hash = ((hash * 1664525) + 1013904223) >>> 0;
    const j = hash % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/* ------------------------------- TMDB ---------------------------------- */

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

function buildDiscoverUrl(shelf, page) {
  const params = new URLSearchParams({
    api_key: TMDB_API_KEY,
    language: 'hu-HU',
    page: String(page),
    include_adult: 'false'
  });

  for (const [key, value] of Object.entries(shelf.params)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }

  if (shelf.windowDays) {
    const now = new Date();
    const from = new Date(now.getTime() - shelf.windowDays * 86400000);
    const dateField = shelf.type === 'series' ? 'first_air_date' : 'primary_release_date';
    params.set(`${dateField}.lte`, ymd(now));
    params.set(`${dateField}.gte`, ymd(from));
  }

  return `${TMDB_BASE_URL}/${shelf.endpoint}?${params.toString()}`;
}

async function tmdbJson(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** TMDB id -> IMDb id, kis párhuzamossággal, hogy ne fussunk rate limitbe. */
async function resolveImdbId(tmdbId, isSeries) {
  const endpoint = isSeries ? `tv/${tmdbId}/external_ids` : `movie/${tmdbId}/external_ids`;
  const data = await tmdbJson(`${TMDB_BASE_URL}/${endpoint}?api_key=${TMDB_API_KEY}`);
  return data?.imdb_id || null;
}

async function mapWithLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function isPlayable(raw, shell) {
  if (!raw || !raw.poster_path) return false;
  const date = raw.release_date || raw.first_air_date;
  if (!date || date > ymd(new Date())) return false;
  if (!raw.vote_average || raw.vote_average <= 0) return false;
  // Magyar nyelvű alkotásnál engedékenyebbek vagyunk, külföldinél szigorúbbak
  const isHu = raw.original_language === 'hu';
  const minVotes = isHu ? 2 : shell.type === 'series' ? 30 : 60;
  return (raw.vote_count || 0) >= minVotes;
}

/* ------------------------------ felépítés ------------------------------ */

async function buildShelf(shelfId) {
  const shelf = SHELVES[shelfId];
  if (!shelf) return [];

  const pages = Array.from({ length: shelf.pages }, (_, i) => i + 1);
  const responses = await Promise.all(pages.map((page) => tmdbJson(buildDiscoverUrl(shelf, page))));

  const raw = responses.flatMap((res) => res?.results || []).filter((item) => isPlayable(item, shelf));

  // TMDB gyakran ad vissza duplikált id-t két oldal között
  const unique = [];
  const seen = new Set();
  for (const item of raw) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    unique.push(item);
  }

  const isSeries = shelf.type === 'series';
  const enriched = await mapWithLimit(unique, IMDB_CONCURRENCY, async (item) => {
    const imdbId = await resolveImdbId(item.id, isSeries);
    if (!imdbId) return null;
    const year = (item.release_date || item.first_air_date || '').slice(0, 4);
    const poster = `https://image.tmdb.org/t/p/w500${item.poster_path}`;
    const title = item.title || item.name || item.original_title || item.original_name;
    return {
      id: imdbId,
      tmdbId: item.id,
      type: shelf.type,
      name: title,
      poster,
      background: item.backdrop_path ? `https://image.tmdb.org/t/p/original${item.backdrop_path}` : poster,
      description: item.overview || `${title} (${year})`,
      releaseInfo: year,
      year,
      imdbRating: item.vote_average ? String(Math.round(item.vote_average * 10) / 10) : undefined
    };
  });

  return enriched.filter(Boolean);
}

/* ------------------------------ snapshot ------------------------------- */

async function readSnapshot() {
  try {
    const stat = await fs.promises.stat(SNAPSHOT_PATH);
    if (snapshotCache && stat.mtimeMs === snapshotMtime) return snapshotCache;
    const parsed = JSON.parse(await fs.promises.readFile(SNAPSHOT_PATH, 'utf8'));
    snapshotCache = parsed;
    snapshotMtime = stat.mtimeMs;
    return parsed;
  } catch {
    return null;
  }
}

/** A cron script ezt hívja: minden réteget újraépít és kiírja a snapshotot. */
async function refreshAll() {
  const out = { generatedAt: new Date().toISOString(), shelves: {} };
  for (const shelfId of Object.keys(SHELVES)) {
    const items = await buildShelf(shelfId);
    out.shelves[shelfId] = items;
  }
  await fs.promises.mkdir(path.dirname(SNAPSHOT_PATH), { recursive: true });
  const tmp = `${SNAPSHOT_PATH}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(out), 'utf8');
  await fs.promises.rename(tmp, SNAPSHOT_PATH);
  memoryCache.clear();
  return out;
}

/* ------------------------------- publikus ------------------------------ */

/**
 * Egy réteg elemei. Sorrend: memória cache -> lemez snapshot -> élő TMDB.
 * Hiba esetén üres tömböt ad, így a hívó visszaeshet a statikus poolra.
 */
async function getDynamicPool(shelfId, { rotate = 'daily' } = {}) {
  const cached = memoryCache.get(shelfId);
  if (cached && Date.now() - cached.ts < MEMORY_TTL_MS) {
    return seededShuffle(cached.items, rotate === 'weekly' ? weeklySeed() : dailySeed(), shelfId);
  }

  let items = null;

  const snapshot = await readSnapshot();
  if (snapshot?.shelves?.[shelfId]?.length) {
    items = snapshot.shelves[shelfId];
  }

  if (!items || items.length === 0) {
    items = await buildShelf(shelfId);
  }

  if (!items || items.length === 0) return [];

  memoryCache.set(shelfId, { ts: Date.now(), items });
  return seededShuffle(items, rotate === 'weekly' ? weeklySeed() : dailySeed(), shelfId);
}

module.exports = {
  SHELVES,
  getDynamicPool,
  refreshAll,
  buildShelf,
  dailySeed,
  weeklySeed,
  seededShuffle
};

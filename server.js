const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('node:crypto');
const net = require('node:net');
const dns = require('node:dns').promises;
const pkg = require('./package.json');
const { createBoundedCache } = require('./src/cache');
const { rankStreams } = require('./src/matching');
const {
  getManifest,
  handleStreamRequest,
  parseConfig: parseAddonConfig,
  getSubtitles,
  ALL_SCRAPERS,
  getRuntimeNoticeMeta,
  getCdnPublicBaseUrl,
  rewriteStaticAssetUrl,
  rewriteMetaMediaUrls
} = require('./src/addon');
const { getOnlineStreamMeta, ALL_CHANNELS } = require('./src/scrapers/onlinestream');
const { getChannelPrograms } = require('./src/epg');
const { getLastSorozatCcDebug, scrapeSorozatCCEmbeds } = require('./src/scrapers/sorozat_cc');
const { extractVideaStreams, extractVideaFCodeStreams } = require('./src/scrapers/videa');
const { cfRequest } = require('./src/utils/http');
const { generateTvPosterSvg, generateTvBackgroundSvg, generateTvLogoSvg } = require('./src/tv_graphics');
const { searchCatalog, getMeta, HUNGARIAN_CLASSIC_SERIES_IDS } = require('./src/catalog');
const { getWeeklyRotationSeed } = require('./src/catalogs');
const { enrichLiveCatalogMetas } = require('./src/live_catalog_epg');
const { getMediaMeta, generateSearchQueries, getSeriesEpisodes } = require('./src/utils/meta');
const { getLiveHlsStream, getRewrittenMasterPlaylist } = require('./src/scrapers/mediaklikk');
const { extractByseStreams } = require('./src/scrapers/dmdamedia');
const {
  recordRequestMetric,
  isAuthorizedStatsRequest,
  getStatsSnapshot,
  exportStatsBackup,
  importStatsBackup,
  renderStatsHtml
} = require('./src/stats');

const app = express();
const PORT = process.env.PORT || 7000;

// Prevent unexpected upstream disconnects or pipe errors from crashing the server
process.on('uncaughtException', (err) => {
  console.warn('[Server Warning] Uncaught exception:', err.message);
});
process.on('unhandledRejection', (reason) => {
  console.warn('[Server Warning] Unhandled rejection:', reason);
});

// Enable CORS for Stremio & Nuvio Web/Mobile clients (full wildcard header support)
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: '*'
}));
app.options('*', cors());

const LEGACY_PUBLIC_HOSTS = new Set([
  'nuvio-magyar-http.onrender.com',
  'nuvio-magyar-http.vercel.app'
]);

const GITHUB_REPO_URL = 'https://github.com/Player798xy/nuvio-magyar-http';
const VERCEL_CLONE_URL = 'https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FPlayer798xy%2Fnuvio-magyar-http';

function getNormalizedRequestHost(req) {
  return String(req.headers['x-forwarded-host'] || req.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
}

function isLegacyAuthorPublicHost(req) {
  if (process.env.PUBLIC_SHUTDOWN === '1') return true;
  if (process.env.ALLOW_LEGACY_PUBLIC_HOST === '1') return false;
  if (process.env.RENDER_SERVICE_ID === 'srv-dbtghautlv9c73fajam0') return true;
  if (String(process.env.RENDER_EXTERNAL_URL || '').toLowerCase().includes('nuvio-magyar-http.onrender.com')) return true;
  if (String(process.env.VERCEL_PROJECT_PRODUCTION_URL || '').toLowerCase() === 'nuvio-magyar-http.vercel.app') return true;
  const host = getNormalizedRequestHost(req);
  if (LEGACY_PUBLIC_HOSTS.has(host)) return true;
  return host.startsWith('nuvio-magyar-http-') && host.endsWith('.vercel.app');
}

function buildPublicShutdownHtml() {
  return `<!DOCTYPE html>
<html lang="hu">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Nyilvános szerver leállítva — Magyar Streaming Pro</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #070707; color: #ececec; display: grid; place-items: center; min-height: 100vh; padding: 20px; }
    .card { max-width: 620px; background: #121212; border: 1px solid #2b2b2b; border-radius: 12px; padding: 28px; line-height: 1.55; }
    h1 { font-size: 22px; margin: 0 0 12px; color: #ff6b6b; }
    p { margin: 0 0 14px; color: #c8c8c8; font-size: 15px; }
    strong { color: #ffffff; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
    a.btn { display: inline-block; padding: 10px 16px; border-radius: 7px; font-weight: 700; font-size: 14px; text-decoration: none; }
    .btn-vercel { background: #ffffff; color: #050505; }
    .btn-gh { background: #10b981; color: #032016; }
  </style>
</head>
<body>
  <main class="card">
    <h1>⛔ Nyilvános szerver véglegesen leállítva</h1>
    <p>
      A fejlesztő a továbbiakban <strong>nem hosztol nyilvános szervert</strong> (a publikus Render és Vercel linkek megszűntek).
    </p>
    <p>
      A kód nyílt forráskódú (MIT): <strong>bárki szabadon nyithat magának saját ingyenes Vercelt</strong>, vagy futtathatja otthon saját gépen / Dockerrel a GitHub repóból.
    </p>
    <p style="font-size:13.5px;color:#9a9a9a">
      <strong>English:</strong> Public hosting has been permanently discontinued. Anyone is free to deploy their own private Vercel instance or self-host via Docker/Node.js from GitHub.
    </p>
    <div class="actions">
      <a class="btn btn-vercel" href="${VERCEL_CLONE_URL}" target="_blank" rel="noopener">▲ Saját Vercel indítása (1 kattintás)</a>
      <a class="btn btn-gh" href="${GITHUB_REPO_URL}" target="_blank" rel="noopener">GitHub &amp; Docker Útmutató →</a>
    </div>
  </main>
</body>
</html>`;
}

function isVercelRequest(req) {
  if (process.env.RENDER || process.env.RENDER_EXTERNAL_URL || process.env.RENDER_SERVICE_ID) return false;
  const host = getNormalizedRequestHost(req);
  return Boolean(process.env.VERCEL || process.env.VERCEL_URL || host.includes('.vercel.app'));
}

// Block author's retired public hosts while allowing private user-hosted / own Vercel forks
app.use((req, res, next) => {
  if (isLegacyAuthorPublicHost(req)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');

    if (req.path === '/api/health') {
      return res.json({
        status: 'discontinued',
        publicHosting: false,
        version: pkg.version || '2.7.0',
        github: GITHUB_REPO_URL,
        timestamp: new Date().toISOString()
      });
    }

    if (req.path === '/manifest.json' || req.path.endsWith('/manifest.json')) {
      return res.json({
        id: 'hu.nuvio.magyar.streams',
        version: pkg.version || '2.7.0',
        name: 'Magyar Streaming Pro [Nyilvános szerver leállítva]',
        description: `A publikus hosztolás megszűnt. Nyiss saját ingyenes Vercel vagy Docker példányt: ${GITHUB_REPO_URL}`,
        logo: `${GITHUB_REPO_URL}/raw/main/public/logo.png`,
        resources: ['stream'],
        types: ['movie', 'series', 'tv'],
        catalogs: [],
        behaviorHints: { configurable: false, configurationRequired: false }
      });
    }

    if (req.path.includes('/stream/')) {
      return res.json({
        streams: [{
          name: '⛔ Nyilvános szerver leállítva',
          title: [
            'A fejlesztő többé nem hosztol nyilvános szervert.',
            'Szabadon nyithatsz saját ingyenes Vercelt vagy Docker szervert:',
            GITHUB_REPO_URL
          ].join('\n'),
          externalUrl: GITHUB_REPO_URL,
          behaviorHints: { notWebReady: true }
        }]
      });
    }

    if (
      req.path.endsWith('.json') ||
      req.path.startsWith('/catalog/') ||
      req.path.includes('/catalog/') ||
      req.path.startsWith('/meta/') ||
      req.path.includes('/meta/') ||
      req.path.startsWith('/subtitles/') ||
      req.path.includes('/subtitles/') ||
      req.path.startsWith('/api/')
    ) {
      return res.status(410).json({
        error: 'Public hosting discontinued. Deploy your own Vercel or self-host instance.',
        github: GITHUB_REPO_URL,
        deployVercel: VERCEL_CLONE_URL
      });
    }

    if (req.path === '/robots.txt') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.send('User-agent: *\nDisallow: /\n');
    }

    return res.status(410).type('html').send(buildPublicShutdownHtml());
  }

  const accessKey = String(process.env.ACCESS_KEY || '').trim();
  if (accessKey) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.path !== '/api/health') {
      const expectedPrefix = `/p/${accessKey}`;
      const hasExactPrefix = req.path === expectedPrefix || req.path.startsWith(`${expectedPrefix}/`);
      if (!hasExactPrefix) {
        return res.status(404).type('text/plain').send('Not Found');
      }
      req._privatePrefix = expectedPrefix;
      const remainder = req.url.slice(expectedPrefix.length);
      req.url = remainder.startsWith('/') ? remainder : (remainder.startsWith('?') ? `/${remainder}` : `/${remainder}`);
    }
  }

  if (req.path === '/uj-link' || req.path === '/uj-link.html' || req.path === '/tamogatas' || req.path === '/tamogatas.html') {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
  } else if (isVercelRequest(req) && (req.path === '/' || req.path === '/configure' || req.path.endsWith('/configure'))) {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
  }

  // Offload heavy static PNG TV artwork & icons on cloud runtimes to jsDelivr CDN
  const cdnBase = getCdnPublicBaseUrl();
  if (cdnBase && req.method === 'GET') {
    const assetMatch = req.path.match(/^\/((?:tv-posters|tv-backgrounds|tv-logos|channels)\/[a-zA-Z0-9._-]+\.png|logo\.png|icon\.png)$/i);
    if (assetMatch && fs.existsSync(path.join(__dirname, 'public', assetMatch[1]))) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.redirect(302, `${cdnBase}/${assetMatch[1]}`);
    }
  }

  res.on('finish', () => {
    recordRequestMetric({ req, res, clientIp: getClientIp(req) });
  });
  next();
});

// Serve static landing & configuration page + logos + channel icons (index: false lets private prefix rewriter handle /)
app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  etag: true,
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
    }
  }
}));

// Explicit static routes for Vercel Serverless compatibility
app.get('/logo.png', (req, res) => {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  res.sendFile(path.join(__dirname, 'public', 'logo.png'));
});

app.get('/icon.png', (req, res) => {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  res.sendFile(path.join(__dirname, 'public', 'icon.png'));
});

app.get('/logo.svg', (req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  res.sendFile(path.join(__dirname, 'public', 'logo.svg'));
});

app.get('/favicon.ico', (req, res) => {
  res.setHeader('Content-Type', 'image/x-icon');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  res.sendFile(path.join(__dirname, 'public', 'favicon.ico'));
});

app.get('/channels/:file', (req, res) => {
  const safeFile = path.basename(req.params.file || '');
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  res.sendFile(path.join(__dirname, 'public', 'channels', safeFile));
});

/**
 * Helper to parse optional configuration from URL segment or query string
 */
function parseConfig(configParam, query = {}) {
  return parseAddonConfig(configParam, query);
}

/**
 * Helper to resolve public Host URL from request
 */
function getHostUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || `127.0.0.1:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}${req._privatePrefix || ''}`;
}

/**
 * Extracts real client IP from Vercel / Reverse Proxy headers
 */
function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) {
    const ip = String(xff).split(',')[0].trim().replace(/^::ffff:/, '');
    if (ip && ip !== '127.0.0.1' && ip !== '::1') return ip;
  }
  const realIp = (req.headers['x-real-ip'] || '').replace(/^::ffff:/, '').trim();
  if (realIp && realIp !== '127.0.0.1' && realIp !== '::1') return realIp;
  return null;
}

// 1. Default Manifest Route
app.get('/manifest.json', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  const config = parseConfig(null, req.query);
  config.hostUrl = getHostUrl(req);
  res.json(getManifest(config));
});

// 2. Configured Manifest Route (/:config/manifest.json)
app.get('/:config/manifest.json', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  const config = parseConfig(req.params.config, req.query);
  config.hostUrl = getHostUrl(req);
  res.json(getManifest(config));
});

/**
 * Ensures strict Stremio stremio-core MetaPreview schema compliance
 * Never allows null posters, numeric releaseInfo, or missing id/type/name
 */
function sanitizeMetaPreview(item, defaultType = 'movie') {
  if (!item || !item.id || !item.name) return null;
  const id = String(item.id).trim();
  const name = String(item.name).trim();
  const type = String(item.type || defaultType).trim();
  if (!id || !name || !type) return null;

  const yearVal = item.releaseInfo || item.year;
  const releaseInfo = yearVal ? String(yearVal).trim() : undefined;

  let poster = item.poster ? String(item.poster).trim() : null;
  if (poster && (!poster.startsWith('http://') && !poster.startsWith('https://'))) {
    poster = null;
  }
  if (!poster && id.startsWith('tt')) {
    poster = `https://images.metahub.space/poster/medium/${id}/img`;
  }

  let background = item.background ? String(item.background).trim() : null;
  if (background && (!background.startsWith('http://') && !background.startsWith('https://'))) {
    background = null;
  }
  if (!background && poster) {
    background = poster;
  }

  const meta = {
    id,
    type,
    name
  };

  if (poster) meta.poster = poster;
  if (background) meta.background = background;
  if (item.logo) meta.logo = String(item.logo);
  if (item.description) meta.description = String(item.description);
  if (releaseInfo) {
    meta.releaseInfo = releaseInfo;
    meta.year = releaseInfo;
  }
  if (item.imdbRating) meta.imdbRating = String(item.imdbRating);
  if (item.posterShape) meta.posterShape = item.posterShape;
  if (item.genres && Array.isArray(item.genres)) meta.genres = item.genres.map(String);
  if (item.behaviorHints && typeof item.behaviorHints === 'object') meta.behaviorHints = item.behaviorHints;

  return meta;
}

// Pre-serialized HTTP catalog response cache (24h browse / weekly rotation key + 304 ETag hits)
const CATALOG_BROWSE_CACHE_MS = 24 * 60 * 60 * 1000;
const CATALOG_STREAM_CACHE_MS = 6 * 60 * 60 * 1000;
const CATALOG_SEARCH_CACHE_MS = 30 * 60 * 1000;
const CATALOG_EMPTY_CACHE_MS = 2 * 60 * 1000;
const CATALOG_RESPONSE_CACHE = createBoundedCache({ maxEntries: 180, ttlMs: CATALOG_BROWSE_CACHE_MS });

// 3. Catalog Routes (Enables searching and browsing Hungarian movies/series in Nuvio & Stremio)
async function handleCatalog(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  const { type, id } = req.params;
  const cleanId = (id || '').replace(/\.json$/, '');
  const extraStr = (req.params.extra || '').replace(/\.json$/, '');

  let searchQuery = req.query.search || '';
  let genreQuery = req.query.genre || '';
  let skip = parseInt(req.query.skip || '0', 10) || 0;

  if (extraStr) {
    const params = new URLSearchParams(extraStr);
    if (params.has('search')) searchQuery = params.get('search');
    if (params.has('genre')) genreQuery = params.get('genre');
    if (params.has('skip')) {
      skip = parseInt(params.get('skip'), 10) || 0;
    } else if (extraStr.includes('skip=')) {
      const m = extraStr.match(/skip=(\d+)/);
      if (m) skip = parseInt(m[1], 10) || 0;
    }
  }

  const cdnBase = getCdnPublicBaseUrl();
  const hostUrl = getHostUrl(req);
  const normSearch = String(searchQuery || '').trim().toLowerCase();
  const normGenre = String(genreQuery || '').trim().toLowerCase();
  const isStreamingCatalog = cleanId.startsWith('hu-stream-');
  const isLiveCatalog = cleanId.startsWith('hu-live-');
  const cacheHostKey = cdnBase ? `cdn:${cdnBase}` : `host:${hostUrl}`;
  const weekSeed = getWeeklyRotationSeed();
  const respCacheKey = `${type}:${cleanId}:${skip}:${normSearch}:genre=${normGenre}:w${weekSeed}:${cacheHostKey}`;

  try {
    const entry = await CATALOG_RESPONSE_CACHE.getOrLoad(
      respCacheKey,
      async () => {
        const rawMetas = await searchCatalog(type, searchQuery, cleanId, { skip, search: searchQuery, genre: genreQuery, hostUrl });
        let metas = (rawMetas || [])
          .map(m => sanitizeMetaPreview(m, type))
          .filter(Boolean);
        if (isLiveCatalog) {
          metas = await enrichLiveCatalogMetas(metas);
        }
        metas = metas.map(m => rewriteMetaMediaUrls(m, cdnBase));
        const json = JSON.stringify({ metas });
        const etag = `W/"${crypto.createHash('sha1').update(json).digest('hex').slice(0, 16)}"`;
        const cacheControl = isLiveCatalog
          ? 'public, max-age=180, s-maxage=180, stale-while-revalidate=60'
          : (isStreamingCatalog
              ? 'public, max-age=0, s-maxage=0, stale-while-revalidate=0'
              : (metas.length === 0
                  ? 'public, max-age=120, s-maxage=300'
                  : (normSearch
                      ? 'public, max-age=1800, s-maxage=7200, stale-while-revalidate=86400'
                      : 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800')));
        return { json, etag, cacheControl, count: metas.length };
      },
      {
        ttlMs: (val) => (isLiveCatalog ? 180 * 1000 : (val?.count > 0 ? (isStreamingCatalog ? CATALOG_STREAM_CACHE_MS : (normSearch ? CATALOG_SEARCH_CACHE_MS : CATALOG_BROWSE_CACHE_MS)) : CATALOG_EMPTY_CACHE_MS)),
        shouldCache: (val) => Boolean(val && typeof val.json === 'string')
      }
    );

    res.setHeader('Cache-Control', entry.cacheControl);
    res.setHeader('ETag', entry.etag);
    const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
    if (ifNoneMatch && (ifNoneMatch === entry.etag || ifNoneMatch.replace(/^W\//, '') === entry.etag.replace(/^W\//, ''))) {
      return res.status(304).end();
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.send(entry.json);
  } catch (err) {
    console.error('[Server] Catalog error:', err);
    res.json({ metas: [] });
  }
}

app.get(['/catalog/:type/:id.json', '/catalog/:type/:id'], handleCatalog);
app.get(['/catalog/:type/:id/:extra.json', '/catalog/:type/:id/:extra'], handleCatalog);
app.get(['/:config/catalog/:type/:id.json', '/:config/catalog/:type/:id'], handleCatalog);
app.get(['/:config/catalog/:type/:id/:extra.json', '/:config/catalog/:type/:id/:extra'], handleCatalog);

// 4. Meta Route (Provides episode lists and details for Hungarian series/movies)
async function handleMeta(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  const { type, prefix } = req.params;
  const combinedId = prefix ? `${prefix}/${req.params.id || ''}` : (req.params.id || '');
  let rawId = combinedId.replace(/\.json$/, '');
  try {
    rawId = decodeURIComponent(rawId);
  } catch (e) {}

  // Offload standard IMDb tt... metadata directly to Cinemeta (0 bytes JSON + 0 outbound scraper traffic)
  const imdbBaseMatch = rawId.match(/^(tt\d+)(?::\d+:\d+)?$/i);
  if (imdbBaseMatch && !HUNGARIAN_CLASSIC_SERIES_IDS.has(imdbBaseMatch[1])) {
    const cinemetaType = type === 'series' ? 'series' : 'movie';
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
    return res.redirect(302, `https://v3-cinemeta.strem.io/meta/${cinemetaType}/${imdbBaseMatch[1]}.json`);
  }

  try {
    const metaObj = await getMeta(type, rawId, getHostUrl(req));
    if (metaObj) {
      const m = metaObj.meta ? { ...metaObj.meta } : { ...metaObj };
      if (!m.id) m.id = rawId;
      if (!m.type) m.type = type;
      if (m.releaseInfo !== undefined && m.releaseInfo !== null) {
        m.releaseInfo = String(m.releaseInfo);
      }
      if (m.poster && !String(m.poster).startsWith('http')) delete m.poster;
      if (m.background && !String(m.background).startsWith('http')) delete m.background;
      if (Array.isArray(m.videos)) {
        m.videos = m.videos.map(v => {
          const cleanV = { ...v };
          cleanV.title = String(cleanV.title || cleanV.name || 'Epizód');
          // Stremio Rust engine (stremio-core) defines `#[serde(alias = "name")] pub title: String` on Video.
          // Having both `title` and `name` causes serde to fail with `duplicate field 'title'`!
          delete cleanV.name;
          delete cleanV.number;
          if (cleanV.season !== undefined) cleanV.season = Math.max(1, Number(cleanV.season) || 1);
          if (cleanV.episode !== undefined) cleanV.episode = Math.max(1, Number(cleanV.episode) || 1);
          if (!cleanV.released) {
            const sNum = cleanV.season || 1;
            const epNum = cleanV.episode || 1;
            cleanV.released = new Date(Date.UTC(2020, (sNum - 1) % 12, Math.min(28, epNum), 12, 0, 0)).toISOString();
          }
          return cleanV;
        });
      }
      const isLiveChannelMeta = type === 'tv' || type === 'channel' || rawId.startsWith('onlinestream-live-') || rawId.startsWith('mediaklikk-live-');
      res.setHeader(
        'Cache-Control',
        isLiveChannelMeta
          ? 'public, max-age=60, s-maxage=180, stale-while-revalidate=300'
          : 'public, max-age=7200, s-maxage=86400, stale-while-revalidate=604800'
      );
      return res.json({ meta: rewriteMetaMediaUrls(m, getCdnPublicBaseUrl()) });
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    res.json({ meta: null });
  } catch (err) {
    console.error('[Server] Meta error:', err);
    res.json({ meta: null });
  }
}

app.get(['/meta/:type/:id.json', '/meta/:type/:id'], handleMeta);
app.get(['/meta/:type/:prefix/:id.json', '/meta/:type/:prefix/:id'], handleMeta);
app.get(['/:config/meta/:type/:id.json', '/:config/meta/:type/:id'], handleMeta);
app.get(['/:config/meta/:type/:prefix/:id.json', '/:config/meta/:type/:prefix/:id'], handleMeta);

// 4b. Subtitles Routes (Hungarian OpenSubtitles v3 + TMDB->IMDb Bridge)
async function handleSubtitles(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  const configParam = req.params.config || req.query.config || null;
  const config = parseConfig(configParam, req.query);
  if (config.subtitles === false) {
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    return res.json({ subtitles: [] });
  }

  const { type, id } = req.params;
  let cleanId = String(id || '').replace(/\.json$/i, '');
  try {
    cleanId = decodeURIComponent(cleanId);
  } catch {}

  try {
    const subtitles = await getSubtitles(type, cleanId);
    res.setHeader(
      'Cache-Control',
      subtitles.length > 0
        ? 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400'
        : 'public, max-age=300, s-maxage=900'
    );
    res.json({ subtitles });
  } catch (err) {
    console.error('[Server] Subtitles error:', err);
    res.json({ subtitles: [] });
  }
}

const subtitleRoutes = [
  '/subtitles/:type/:id.json',
  '/subtitles/:type/:id',
  '/subtitles/:type/:id/:extra.json',
  '/subtitles/:type/:id/:extra'
];
const configuredSubtitleRoutes = [
  '/:config/subtitles/:type/:id.json',
  '/:config/subtitles/:type/:id',
  '/:config/subtitles/:type/:id/:extra.json',
  '/:config/subtitles/:type/:id/:extra'
];
app.get(subtitleRoutes, handleSubtitles);
app.get(configuredSubtitleRoutes, handleSubtitles);

// 5. Default and Configured Stream Routes (/stream/:type/:id.json)
async function handleStream(req, res) {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    const { config: configParam, type, prefix } = req.params;
    let rawId = prefix ? `${prefix}/${req.params.id || ''}` : (req.params.id || '');
    let cleanId = rawId.replace(/\.json$/, '');
    try {
      cleanId = decodeURIComponent(cleanId);
    } catch (e) {}

    const config = parseConfig(configParam, req.query);
    config.hostUrl = getHostUrl(req);
    config.clientIp = getClientIp(req);
    const result = await handleStreamRequest(type, cleanId, config);
    const cleanStreams = (result.streams || []).map(s => {
      const copy = { ...s };
      // Stremio Rust engine (stremio-core) defines `#[serde(alias = "title")] pub description: Option<String>` on Stream.
      // Having both `title` and `description` causes serde to fail with `duplicate field 'description'`!
      if (copy.title && copy.description) {
        delete copy.description;
      }
      return copy;
    });

    const isLive = type === 'tv' || type === 'channel' || cleanId.startsWith('onlinestream-live-') || cleanId.startsWith('mediaklikk-live-') || cleanId.startsWith('hu-live-lineup-');
    const hasEphemeralDMDAMediaStream = cleanStreams.some(stream => {
      if (stream?.source !== 'dmdamedia' || !stream.url) return false;
      try {
        const url = new URL(stream.url);
        const upstreamUrl = url.pathname === '/proxy/byse'
          ? new URL(url.searchParams.get('url') || '')
          : url;
        return /(?:^|\.)r66nv9ed\.com$/i.test(upstreamUrl.hostname) &&
          ['t', 's', 'e'].every(key => upstreamUrl.searchParams.has(key));
      } catch {
        return false;
      }
    });
    res.locals.statStreamType = isLive ? 'stream_live' : 'stream_vod';
    if (isLive) {
      const tvMeta = getOnlineStreamMeta(cleanId, config.hostUrl);
      const chName = tvMeta?.meta?.name;
      if (chName) res.locals.statLabel = `${chName} [Élő TV]`;
    } else if (result.metaInfo && (result.metaInfo.hungarianTitle || result.metaInfo.englishTitle)) {
      const mTitle = result.metaInfo.hungarianTitle || result.metaInfo.englishTitle;
      const mYear = result.metaInfo.year ? ` (${result.metaInfo.year})` : '';
      res.locals.statLabel = `${mTitle}${mYear}`;
    }

    const hasSignedSorozatCcStreams = cleanStreams.some(stream => stream.source === 'sorozatcc');
    if (config.previewMigration || hasSignedSorozatCcStreams || hasEphemeralDMDAMediaStream) {
      // Signed Sorozat.cc and DMDAMedia Byse URLs must never be retained by browser or CDN caches.
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    } else if (cleanStreams.length === 0) {
      res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=120, stale-while-revalidate=300');
    } else if (cleanId.startsWith('mediaklikk-live-')) {
      res.setHeader('Cache-Control', 'private, max-age=60');
    } else if (isLive) {
      res.setHeader('Cache-Control', 'public, max-age=180, s-maxage=300, stale-while-revalidate=600');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=1800, stale-while-revalidate=3600');
    }

    res.json({ streams: cleanStreams });
  } catch (err) {
    console.error('[Server] Stream error:', err);
    res.json({ streams: [] });
  }
}

const streamRoutes = [
  '/stream/:type/:id.json',
  '/stream/:type/:id',
  '/stream/:type/:prefix/:id.json',
  '/stream/:type/:prefix/:id'
];
const configuredStreamRoutes = [
  '/:config/stream/:type/:id.json',
  '/:config/stream/:type/:id',
  '/:config/stream/:type/:prefix/:id.json',
  '/:config/stream/:type/:prefix/:id'
];
app.get(streamRoutes, handleStream);
app.get(configuredStreamRoutes, handleStream);

// 7. Live TV HLS Master Playlist Rewriter (Orders 1080p Full HD first so Nuvio starts in 1080p)

// 7b. Sorozat.cc HLS proxy: keep rotating StreamRuby CDN DNS resolution server-side.
const { Readable } = require('node:stream');
const STREAMRUBY_PROXY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const SOROZAT_CC_PUBLIC_HOST_CACHE = new Map();

function isAllowedSorozatCcHost(hostname, kind = 'streamruby') {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (kind === 'voe') {
    return host === 'cloudwindow-route.com' || host.endsWith('.cloudwindow-route.com');
  }
  if (kind === 'dood') {
    return host === 'cloudatacdn.com' || host.endsWith('.cloudatacdn.com');
  }
  return host === 'streamruby.com' || host.endsWith('.streamruby.com') ||
    host === 'streamruby.net' || host.endsWith('.streamruby.net');
}

function isValidSorozatCcTarget(target, kind) {
  try {
    const url = target instanceof URL ? target : new URL(String(target || ''));
    if (url.protocol !== 'https:' || url.username || url.password ||
        (url.port && url.port !== '443') || net.isIP(url.hostname) ||
        /(?:^|\/)\.\.(?:\/|$)/.test(url.pathname) ||
        !isAllowedSorozatCcHost(url.hostname, kind)) return false;
    if (kind === 'voe') return url.pathname.startsWith('/engine/hls2/') && ['t', 's', 'e', 'i'].every(key => url.searchParams.has(key));
    if (kind === 'dood') {
      return /[A-Za-z0-9]{10}$/.test(url.pathname) &&
        /^[A-Za-z0-9_-]{8,100}$/.test(url.searchParams.get('token') || '') &&
        /^\d{13}$/.test(url.searchParams.get('expiry') || '');
    }
    return kind === 'streamruby';
  } catch { return false; }
}

async function isPublicSorozatCcHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  const cached = SOROZAT_CC_PUBLIC_HOST_CACHE.get(host);
  if (cached && cached.until > Date.now()) return cached.ok;
  let ok = false;
  try {
    const rows = await dns.lookup(host, { all: true, verbatim: true });
    ok = rows.length > 0 && rows.every(({ address }) => {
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
  } catch {}
  SOROZAT_CC_PUBLIC_HOST_CACHE.set(host, { ok, until: Date.now() + 300000 });
  return ok;
}

function makeSorozatCcProxyUrl(base, target, headers, kind = 'streamruby') {
  const params = new URLSearchParams({ url: target, kind });
  if (headers && Object.keys(headers).length) {
    params.set('headers', Buffer.from(JSON.stringify(headers)).toString('base64url'));
  }
  return `${base}/proxy/sorozatcc?${params.toString()}`;
}
app.all('/proxy/sorozatcc', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Accept, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!['GET', 'HEAD'].includes(req.method)) return res.status(405).end('Method Not Allowed');

  let target;
  let requestHeaders = {};
  const kind = String(req.query.kind || 'streamruby').toLowerCase();
  if (!['streamruby', 'voe', 'dood'].includes(kind)) return res.status(400).end('Invalid source kind');
  try {
    target = new URL(String(req.query.url || ''));
    if (!isValidSorozatCcTarget(target, kind)) return res.status(403).end('Forbidden upstream URL');
    const encoded = kind === 'streamruby' ? String(req.query.headers || '') : '';
    if (encoded.length > 8192) return res.status(400).end('Invalid headers');
    if (encoded) {
      requestHeaders = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (!requestHeaders || typeof requestHeaders !== 'object' || Array.isArray(requestHeaders)) throw new Error('invalid headers');
    }
  } catch {
    return res.status(400).end('Invalid proxy URL');
  }

  const headers = {
    'User-Agent': kind === 'dood' ? STREAMRUBY_PROXY_UA : String(requestHeaders['User-Agent'] || STREAMRUBY_PROXY_UA),
    'Accept': req.get('accept') || '*/*'
  };
  if (kind === 'dood') headers.Referer = 'https://playmogo.com/';
  else if (kind === 'streamruby') {
    if (requestHeaders.Referer) headers.Referer = String(requestHeaders.Referer);
    if (requestHeaders.Origin) headers.Origin = String(requestHeaders.Origin);
    if (requestHeaders.Cookie) headers.Cookie = String(requestHeaders.Cookie).slice(0, 4096);
  }
  if (req.get('range')) headers.Range = req.get('range');

  try {
    let currentUrl = target;
    let upstream = null;
    for (let redirect = 0; redirect <= 5; redirect++) {
      if (!isValidSorozatCcTarget(currentUrl, kind) ||
          !(await isPublicSorozatCcHost(currentUrl.hostname))) {
        return res.status(403).end('Blocked upstream URL or non-public host');
      }
      const upstreamController = new AbortController();
      const headerTimeout = setTimeout(() => upstreamController.abort(), 15000);
      try {
        upstream = await fetch(currentUrl.href, {
          method: req.method,
          headers,
          redirect: 'manual',
          signal: upstreamController.signal
        });
      } finally {
        clearTimeout(headerTimeout);
      }
      if (![301, 302, 303, 307, 308].includes(upstream.status)) break;
      const location = upstream.headers.get('location');
      await upstream.body?.cancel().catch(() => {});
      if (!location || redirect === 5) return res.status(502).end('Invalid upstream redirect');
      try { currentUrl = new URL(location, currentUrl); }
      catch { return res.status(502).end('Invalid upstream redirect URL'); }
    }
    if (!upstream) return res.status(502).end('Missing upstream response');
    const finalUrl = currentUrl;

    // Safe, opt-in diagnostics: expose status and a short body preview without URLs or request headers.
    res.setHeader('X-Sorozat-Proxy', 'hit');
    res.setHeader('X-Sorozat-Upstream-Status', String(upstream.status));
    res.setHeader('X-Sorozat-Upstream-Host', finalUrl.hostname);

    if (String(req.query.debug || '') === 'chain') {
      const report = [];
      const describe = (label, response, url) => {
        let host = 'unknown';
        try { host = new URL(response.url || url).hostname; } catch {}
        report.push(
          label + '_status=' + response.status,
          label + '_host=' + host,
          label + '_content_type=' + (response.headers.get('content-type') || '')
        );
      };
      const getFirstChild = (textBody, baseUrl) => {
        for (const line of String(textBody || '').split(/\\r?\\n/)) {
          const value = line.trim();
          if (!value || value.startsWith('#')) {
            const match = value.match(/URI="([^"]+)"/);
            if (match) {
              try {
                const candidate = new URL(match[1], baseUrl);
                if (candidate.protocol === 'https:' && isValidSorozatCcTarget(candidate, kind)) return candidate.href;
              } catch {}
            }
            continue;
          }
          try {
            const candidate = new URL(value, baseUrl);
            if (candidate.protocol === 'https:' && isValidSorozatCcTarget(candidate, kind)) return candidate.href;
          } catch {}
        }
        return null;
      };
      try {
        const safeHeaderHost = (value) => {
          try {
            const parsed = new URL(String(value || ''));
            return parsed.hostname + parsed.pathname;
          } catch { return ''; }
        };
        report.push(
          'request_referer=' + safeHeaderHost(headers.Referer),
          'request_origin=' + safeHeaderHost(headers.Origin),
          'request_user_agent=' + (headers['User-Agent'] ? 'present' : 'missing'),
          'request_cookie=' + (headers.Cookie ? 'present_length_' + headers.Cookie.length : 'missing'),
          'request_accept=' + String(headers.Accept || '').slice(0, 100)
        );
        describe('master', upstream, target.href);
        report.push(
          'master_status_text=' + String(upstream.statusText || ''),
          'master_server=' + String(upstream.headers.get('server') || ''),
          'master_via=' + String(upstream.headers.get('via') || ''),
          'master_cf_ray=' + String(upstream.headers.get('cf-ray') || ''),
          'master_redirected=' + String(upstream.redirected)
        );
        const rootType = upstream.headers.get('content-type') || '';
        const rootIsPlaylist = upstream.ok && (/mpegurl|vnd\\.apple\\.mpegurl/i.test(rootType) || /\\.m3u8(?:$|[?#])/i.test(finalUrl.href));
        if (rootIsPlaylist) {
          const rootBody = await upstream.text();
          report.push('master_body=' + rootBody.slice(0, 120).replace(/[\r\n]+/g, ' '));
          let childUrl = getFirstChild(rootBody, finalUrl);
          for (let depth = 1; depth <= 2 && childUrl; depth++) {
            const childHeaders = { ...headers };
            if (depth === 2) childHeaders.Range = 'bytes=0-0';
            const child = await fetch(childUrl, {
              method: 'GET',
              headers: childHeaders,
              redirect: 'manual',
              signal: AbortSignal.timeout(15000)
            });
            const childFinal = new URL(child.url || childUrl);
            if (!isValidSorozatCcTarget(childFinal, kind) || !(await isPublicSorozatCcHost(childFinal.hostname))) {
              report.push('child' + depth + '_blocked_host=true');
              break;
            }
            describe('child' + depth, child, childUrl);
            const childType = child.headers.get('content-type') || '';
            const childIsPlaylist = child.ok && (/mpegurl|vnd\\.apple\\.mpegurl/i.test(childType) || /\\.m3u8(?:$|[?#])/i.test(childFinal.href));
            if (childIsPlaylist && depth === 1) {
              const childBody = await child.text();
              report.push('variant_body=' + childBody.slice(0, 120).replace(/[\\r\\n]+/g, ' '));
              childUrl = getFirstChild(childBody, childFinal);
            } else {
              if (child.body) await child.body.cancel().catch(() => {});
              break;
            }
          }
        } else if (req.method === 'GET') {
          const body = await upstream.text();
          report.push('body_preview=' + body.slice(0, 160).replace(/[\\r\\n]+/g, ' '));
        }
      } catch (diagnosticError) {
        report.push('diagnostic_error=' + String(diagnosticError.message || diagnosticError).slice(0, 160));
      }
      console.log('[SorozatCC HLS chain diagnostic]', JSON.stringify(report));
      res.status(200).type('text/plain').send(['proxy=hit', ...report].join('\\n'));
      return;
    }

    if (String(req.query.debug || '') === '1') {
      const preview = req.method === 'GET' ? (await upstream.text()).slice(0, 240).replace(/[\\r\\n]+/g, ' ') : '';
      res.status(200).type('text/plain').send([
        'proxy=hit',
        'upstream_status=' + upstream.status,
        'upstream_ok=' + upstream.ok,
        'upstream_host=' + finalUrl.hostname,
        'content_type=' + (upstream.headers.get('content-type') || ''),
        'body_preview=' + preview
      ].join('\\n'));
      return;
    }

    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist = req.method === 'GET' &&
      (/mpegurl|vnd\.apple\.mpegurl/i.test(contentType) || /\.m3u8(?:$|[?#])/i.test(finalUrl.href));
    if (isPlaylist && upstream.ok) {
      const playlist = await upstream.text();
      const base = getHostUrl(req).replace(/\/+$/, '');
      const rewrite = (value) => {
        const raw = String(value || '').trim();
        if (!raw || raw.startsWith('data:')) return value;
        try {
          const absolute = new URL(raw, finalUrl).href;
          const parsed = new URL(absolute);
          if (kind === 'voe' && isAllowedSorozatCcHost(parsed.hostname, 'voe')) {
            for (const [key, val] of finalUrl.searchParams.entries()) {
              if (!parsed.searchParams.has(key)) parsed.searchParams.set(key, val);
            }
          }
          if (!isValidSorozatCcTarget(parsed, kind)) return value;
          return makeSorozatCcProxyUrl(base, parsed.href, requestHeaders, kind);
        } catch { return value; }
      };
      const rewritten = playlist.split(/\r?\n/).map(line => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${rewrite(uri)}"`);
        }
        return rewrite(trimmed);
      }).join('\n');
      res.status(upstream.status);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      return res.end(rewritten);
    }

    res.status(upstream.status);
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'last-modified', 'etag']) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    if (req.method === 'HEAD' || !upstream.body) return res.end();
    const bodyStream = Readable.fromWeb(upstream.body);
    res.on('close', () => { if (!res.writableEnded) bodyStream.destroy(); });
    return bodyStream.on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    if (!res.headersSent) res.status(502).end('Sorozat.cc upstream request failed');
    else res.destroy();
  }
});

// 7b2. Zero-Proxy Redirect Endpoint (legacy /proxy/hls URLs redirect directly with 0 server transfer)
app.all(['/proxy/hls.m3u8', '/proxy/hls'], (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).send('Method Not Allowed');
  }

  const targetUrl = String(req.query.url || '').trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    return res.status(400).send('#EXTM3U\n#EXT-X-ERROR: Missing or invalid url param\n');
  }

  return res.redirect(302, targetUrl);
});

// 7b1. Byse HLS proxy with automatic signed-URL renewal.
// Android requests only this addon; the addon supplies Byse browser headers,
// rewrites every playlist URI, and refreshes expired CDN signatures on demand.
const BYSE_CDN_APPROVAL_CACHE = new Map();
const BYSE_PUBLIC_HOST_CACHE = new Map();

app.all('/proxy/byse', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).send('Method Not Allowed');

  const videoCode = String(req.query.code || '');
  const requestedHeight = Number(req.query.quality) || 720;
  if (!/^[a-z0-9_-]{4,80}$/i.test(videoCode)) return res.status(400).send('Invalid Byse video code');

  const parseEmbed = value => {
    try {
      const u = new URL(String(value || ''));
      const m = u.pathname.match(/^\/e\/([a-z0-9_-]{4,80})\/?$/i);
      return u.protocol === 'https:' && /^byse[a-z0-9]*\.(?:com|to)$/i.test(u.hostname) &&
        m && m[1].toLowerCase() === videoCode.toLowerCase() ? u : null;
    } catch { return null; }
  };
  const parseHls = value => {
    try {
      const u = new URL(String(value || ''));
      if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') ||
          net.isIP(u.hostname) || !/^\/hls2\//i.test(u.pathname) || /(?:^|\/)\.\.(?:\/|$)/.test(u.pathname)) return null;
      return u;
    } catch { return null; }
  };
  const publicHost = async host => {
    const cached = BYSE_PUBLIC_HOST_CACHE.get(host);
    if (cached && cached.until > Date.now()) return cached.ok;
    let ok = false;
    try {
      const rows = await dns.lookup(host, { all: true, verbatim: true });
      ok = rows.length > 0 && rows.every(({ address }) => {
        if (net.isIP(address) === 4) {
          const [a,b] = address.split('.').map(Number);
          return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
            (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127));
        }
        const ip = address.toLowerCase();
        return net.isIP(address) === 6 && ip !== '::' && ip !== '::1' &&
          !/^f[cd]/.test(ip) && !/^fe[89ab]/.test(ip) && !ip.startsWith('ff');
      });
    } catch {}
    BYSE_PUBLIC_HOST_CACHE.set(host, { ok, until: Date.now() + 300000 });
    return ok;
  };
  const embed = parseEmbed(req.query.ref);
  if (!embed) return res.status(403).send('Invalid Byse embed URL');

  let approval = BYSE_CDN_APPROVAL_CACHE.get(videoCode.toLowerCase());
  if (!approval || approval.until <= Date.now()) {
    try {
      const data = await extractByseStreams(embed.href);
      const hosts = [...new Set((data?.sources || []).map(x => {
        const u = parseHls(x.url);
        return u ? u.hostname.toLowerCase() : null;
      }).filter(Boolean))];
      approval = { hosts, until: Date.now() + 300000 };
    } catch { approval = { hosts: [], until: Date.now() + 30000 }; }
    BYSE_CDN_APPROVAL_CACHE.set(videoCode.toLowerCase(), approval);
    if (BYSE_CDN_APPROVAL_CACHE.size > 100) {
      const first = BYSE_CDN_APPROVAL_CACHE.keys().next().value;
      if (first) BYSE_CDN_APPROVAL_CACHE.delete(first);
    }
  }

  let target = parseHls(req.query.url);
  let baseUrl = parseHls(req.query.base || req.query.url);
  if (!target || !baseUrl || target.hostname.toLowerCase() !== baseUrl.hostname.toLowerCase() ||
      !approval.hosts.includes(target.hostname.toLowerCase()) ||
      !approval.hosts.includes(baseUrl.hostname.toLowerCase()) || !(await publicHost(target.hostname))) {
    return res.status(403).send('Invalid or unapproved Byse CDN URL');
  }

  const sourceHeaders = (() => {
    try {
      const obj = JSON.parse(Buffer.from(String(req.query.headers || ''), 'base64url').toString('utf8'));
      return Object.fromEntries(Object.entries(obj || {}).filter(([k,v]) =>
        /^(referer|origin|user-agent)$/i.test(k) && typeof v === 'string' && v.length <= 2048
      ).map(([k,v]) => [k.toLowerCase(), v]));
    } catch { return {}; }
  })();
  const referer = (() => {
    try {
      const u = new URL(sourceHeaders.referer || embed.href);
      const m = u.pathname.match(/^\/e\/([a-z0-9_-]{4,80})\/?$/i);
      return u.protocol === 'https:' && /^byse[a-z0-9]*\.(?:com|to)$/i.test(u.hostname) &&
        m && m[1].toLowerCase() === videoCode.toLowerCase() ? u.href : embed.href;
    } catch { return embed.href; }
  })();
  const origin = (() => {
    try {
      const u = new URL(sourceHeaders.origin || new URL(referer).origin);
      return u.origin === new URL(referer).origin ? u.origin : new URL(referer).origin;
    } catch { return embed.origin; }
  })();
  const userAgent = sourceHeaders['user-agent'] ||
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';
  const fetchUpstream = url => {
    const headers = { 'User-Agent': userAgent, Accept: '*/*', Referer: referer, Origin: origin };
    if (req.headers.range) headers.Range = req.headers.range;
    return fetch(url.href, { method: req.method, headers, redirect: 'follow', signal: AbortSignal.timeout(25000) });
  };

  try {
    let upstream = await fetchUpstream(target);
    if ([401,403,404,410].includes(upstream.status)) {
      try {
        const fresh = await extractByseStreams(embed.href);
        const source = fresh?.sources?.find(x => Number(x.height) === requestedHeight) || fresh?.sources?.[0];
        const freshBase = parseHls(source?.url);
        const freshHosts = (fresh?.sources || []).map(x => parseHls(x.url)?.hostname.toLowerCase()).filter(Boolean);
        if (freshBase && freshHosts.includes(freshBase.hostname.toLowerCase()) && await publicHost(freshBase.hostname)) {
          approval = { hosts: [...new Set(freshHosts)], until: Date.now() + 300000 };
          BYSE_CDN_APPROVAL_CACHE.set(videoCode.toLowerCase(), approval);
          const oldDir = baseUrl.pathname.slice(0, baseUrl.pathname.lastIndexOf('/') + 1);
          const relative = target.pathname.startsWith(oldDir) ? target.pathname.slice(oldDir.length) : '';
          const retryUrl = relative ? new URL(relative, freshBase) : new URL(freshBase.href);
          if (relative) retryUrl.search = freshBase.search;
          const retry = await fetchUpstream(retryUrl);
          if (retry.ok) { upstream = retry; target = retryUrl; baseUrl = freshBase; }
        }
      } catch (e) { console.warn('[Byse HLS Proxy] signature refresh failed:', e?.message || String(e)); }
    }

    res.status(upstream.status);
    for (const key of ['content-type','content-range','accept-ranges','last-modified']) {
      const value = upstream.headers.get(key);
      if (value) res.setHeader(key, value);
    }
    const ct = String(upstream.headers.get('content-type') || '').toLowerCase();
    const playlist = /mpegurl|\.m3u8/i.test(ct) || /\.m3u8(?:$|[?#])/i.test(upstream.url || target.href);
    if (playlist && upstream.ok && req.method !== 'HEAD') {
      const body = await upstream.text();
      const hostUrl = getHostUrl(req).replace(/\/+$/, '');
      const rewrite = raw => {
        try {
          const u = new URL(raw, upstream.url || target.href);
          if (u.protocol !== 'https:') return raw;
          const params = new URLSearchParams({
            code: videoCode, quality: String(requestedHeight), base: baseUrl.href, url: u.href,
            ref: embed.href,
            headers: Buffer.from(JSON.stringify({ referer, origin, 'user-agent': userAgent })).toString('base64url')
          });
          return hostUrl + '/proxy/byse?' + params.toString();
        } catch { return raw; }
      };
      const rewritten = body.split(/\r?\n/).map(line => {
        const t = line.trim();
        if (!t) return line;
        return t.startsWith('#') ? line.replace(/URI="([^"]+)"/g, (_m, uri) => 'URI="' + rewrite(uri) + '"') : rewrite(t);
      }).join('\n');
      res.setHeader('Content-Type','application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Content-Length',Buffer.byteLength(rewritten));
      return res.send(rewritten);
    }
    if (req.method === 'HEAD' || !upstream.body) return res.end();
    const { Readable } = require('node:stream');
    return Readable.fromWeb(upstream.body).pipe(res);
  } catch (e) {
    console.warn('[Byse HLS Proxy] upstream request failed:', e?.message || String(e));
    if (!res.headersSent) return res.status(502).send('Byse upstream request failed');
    return res.destroy(e);
  }
});


/**
 * Three-day Hungarian EPG feed. Program timestamps are ISO-8601 and channel IDs
 * match the existing live-stream metadata IDs used by the client.
 */
let fullEpgCache = { expiresAt: 0, payload: null };
let fullEpgInflight = null;
app.get('/epg.json', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=1800');
  try {
    if (fullEpgCache.payload && fullEpgCache.expiresAt > Date.now()) {
      return res.json(fullEpgCache.payload);
    }
    if (!fullEpgInflight) {
      fullEpgInflight = (async () => {
        const channels = [];
        const concurrency = 8;
        let cursor = 0;
        const worker = async () => {
          while (cursor < ALL_CHANNELS.length) {
            const index = cursor++;
            const channel = ALL_CHANNELS[index];
            let programs = [];
            try {
              programs = await Promise.race([
                getChannelPrograms(channel.name, channel.id),
                new Promise(resolve => setTimeout(() => resolve([]), 4500))
              ]);
            } catch {}
            channels[index] = {
              id: channel.id,
              streamId: channel.id,
              channelId: channel.channelId,
              name: channel.name,
              category: channel.category,
              logo: rewriteStaticAssetUrl(`${getHostUrl(req)}/tv-logos/${channel.channelId}.png`, getCdnPublicBaseUrl()),
              description: channel.description || '',
              programs: (programs || []).map(program => ({
                title: program.title,
                episodeTitle: program.episodeTitle || '',
                start: new Date(program.startMs).toISOString(),
                end: new Date(program.endMs).toISOString(),
                category: program.category || program.genre || '',
                description: program.shortDesc || ''
              }))
            };
          }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, ALL_CHANNELS.length) }, worker));
        const today = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(new Date());
        const [year, month, day] = today.split('-').map(Number);
        const dates = [0, 1, 2].map(offset =>
          new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10)
        );
        return { generatedAt: new Date().toISOString(), timezone: 'Europe/Budapest', dates, channels };
      })();
    }
    const payload = await fullEpgInflight;
    fullEpgCache = { payload, expiresAt: Date.now() + 5 * 60 * 1000 };
    return res.json(payload);
  } catch (error) {
    console.warn('[EPG] Failed to build full schedule:', error?.message || String(error));
    return res.status(502).json({ error: 'EPG temporarily unavailable', channels: [] });
  } finally {
    fullEpgInflight = null;
  }
});

// 7b2. XSPF Playlist Endpoint for VLC Media Player and Kodi
app.get(['/playlist.xspf', '/tv.xspf'], async (req, res) => {
  res.setHeader('Content-Type', 'application/xspf+xml; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="nuvio-magyar-tv.xspf"');
  res.setHeader('Access-Control-Allow-Origin', '*');

  const hostUrl = getHostUrl(req);
  const { ALL_CHANNELS, ONLINESTREAM_CATEGORIES } = require('./src/scrapers/onlinestream');
  const catMap = new Map(ONLINESTREAM_CATEGORIES.map(c => [c.id, c.name]));

  const escapeXml = (unsafe) => (unsafe || '').replace(/[<>&'"]/g, c => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
    }
  });

  const tracks = [];
  for (const ch of ALL_CHANNELS) {
    const catName = catMap.get(ch.category) || 'Magyar TV';
    let targetStream = '';

    if (ch.channelId === '4740') {
      targetStream = 'https://videa.hu/static/live/8.3754346.2530409.1.0.1.1/index.m3u8';
    } else if (ch.streams && ch.streams.length > 0) {
      targetStream = ch.streams[0].url || ch.streams[0].playerUrl;
    }

    if (!targetStream && ch.mtvaKey) {
      targetStream = `${hostUrl}/api/live/mtv1live.m3u8`;
    }

    if (targetStream) {
      const logoUrl = rewriteStaticAssetUrl(`${hostUrl}/tv-logos/${ch.channelId}.png`, getCdnPublicBaseUrl());
      tracks.push(`    <track>
      <title>${escapeXml(ch.name)}</title>
      <creator>${escapeXml(catName)}</creator>
      <album>Nuvio Magyar TV</album>
      <location>${escapeXml(targetStream)}</location>
      <image>${escapeXml(logoUrl)}</image>
      <annotation>${escapeXml(ch.description)}</annotation>
    </track>`);
    }
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<playlist version="1" xmlns="http://xspf.org/ns/0/">
  <title>Nuvio Magyar TV - Élő TV Csatornák (112 Adó)</title>
  <creator>Nuvio Magyar Streaming Pro</creator>
  <info>${hostUrl}</info>
  <trackList>
${tracks.join('\n')}
  </trackList>
</playlist>`;

  res.send(xml);
});

// 7b3. M3U / M3U8 Playlist Endpoint for IPTV Players
app.get(['/playlist.m3u', '/playlist.m3u8', '/tv.m3u', '/tv.m3u8'], async (req, res) => {
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="nuvio-magyar-tv.m3u"');
  res.setHeader('Access-Control-Allow-Origin', '*');

  const hostUrl = getHostUrl(req);
  const { ALL_CHANNELS, ONLINESTREAM_CATEGORIES } = require('./src/scrapers/onlinestream');
  const catMap = new Map(ONLINESTREAM_CATEGORIES.map(c => [c.id, c.name]));

  const lines = ['#EXTM3U name="Nuvio Magyar TV"'];

  for (const ch of ALL_CHANNELS) {
    const catName = catMap.get(ch.category) || 'Magyar TV';
    let targetStream = '';

    if (ch.channelId === '4740') {
      targetStream = 'https://videa.hu/static/live/8.3754346.2530409.1.0.1.1/index.m3u8';
    } else if (ch.streams && ch.streams.length > 0) {
      targetStream = ch.streams[0].url || ch.streams[0].playerUrl;
    }

    if (targetStream) {
      const logoUrl = rewriteStaticAssetUrl(`${hostUrl}/tv-logos/${ch.channelId}.png`, getCdnPublicBaseUrl());
      lines.push(`#EXTINF:-1 tvg-id="${ch.channelId}" tvg-name="${ch.name}" tvg-logo="${logoUrl}" group-title="${catName}",${ch.name}`);
      lines.push(targetStream);
    }
  }

  res.send(lines.join('\n'));
});

// 7c. High-Resolution Dynamic TV Artwork (600x900 PNG Poster, 1280x720 PNG Backdrop, 500x500 PNG Logo)
app.get(['/tv-poster/:id', '/tv-poster/:id.png', '/tv-poster/:id.svg'], (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  const rawId = (req.params.id || '').replace(/\.(svg|png)$/i, '');
  const pngPath = path.join(__dirname, 'public', 'tv-posters', `${rawId}.png`);
  if (fs.existsSync(pngPath)) {
    const cdnBase = getCdnPublicBaseUrl();
    if (cdnBase) return res.redirect(302, `${cdnBase}/tv-posters/${rawId}.png`);
    res.setHeader('Content-Type', 'image/png');
    return res.sendFile(pngPath);
  }
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  const meta = getOnlineStreamMeta(rawId, getHostUrl(req));
  const chData = meta?.meta || { name: 'Élő TV', category: 'hu-live-orszagos' };
  res.send(generateTvPosterSvg(chData));
});

app.get(['/tv-background/:id', '/tv-background/:id.png', '/tv-background/:id.svg'], (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  const rawId = (req.params.id || '').replace(/\.(svg|png)$/i, '');
  const pngPath = path.join(__dirname, 'public', 'tv-backgrounds', `${rawId}.png`);
  if (fs.existsSync(pngPath)) {
    const cdnBase = getCdnPublicBaseUrl();
    if (cdnBase) return res.redirect(302, `${cdnBase}/tv-backgrounds/${rawId}.png`);
    res.setHeader('Content-Type', 'image/png');
    return res.sendFile(pngPath);
  }
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  const meta = getOnlineStreamMeta(rawId, getHostUrl(req));
  const chData = meta?.meta || { name: 'Élő TV', category: 'hu-live-orszagos' };
  res.send(generateTvBackgroundSvg(chData));
});

app.get(['/tv-logo/:id', '/tv-logo/:id.png', '/tv-logo/:id.svg'], (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800');
  const rawId = (req.params.id || '').replace(/\.(svg|png)$/i, '');
  const pngPath = path.join(__dirname, 'public', 'tv-logos', `${rawId}.png`);
  if (fs.existsSync(pngPath)) {
    const cdnBase = getCdnPublicBaseUrl();
    if (cdnBase) return res.redirect(302, `${cdnBase}/tv-logos/${rawId}.png`);
    res.setHeader('Content-Type', 'image/png');
    return res.sendFile(pngPath);
  }
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  const meta = getOnlineStreamMeta(rawId, getHostUrl(req));
  const chData = meta?.meta || { name: 'Élő TV', category: 'hu-live-orszagos' };
  res.send(generateTvLogoSvg(chData));
});

app.get(['/api/live/:streamId', '/hls/live/:streamId'], async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  const rawStreamId = (req.params.streamId || 'mtv4live').replace(/\.m3u8$/i, '');
  const quality = req.query.q || '1080p';
  const clientIp = getClientIp(req);

  try {
    const playlist = await getRewrittenMasterPlaylist(rawStreamId, quality, clientIp);
    if (playlist) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      return res.send(playlist);
    }

    const originalUrl = await getLiveHlsStream(rawStreamId, clientIp);
    if (originalUrl) {
      return res.redirect(originalUrl);
    }

    res.status(404).send('#EXTM3U\n#EXT-X-ERROR: Stream not found\n');
  } catch (err) {
    console.error(`[Server] Live stream error for ${rawStreamId}:`, err);
    res.status(500).send('#EXTM3U\n#EXT-X-ERROR: Failed to load stream\n');
  }
});

// 8. Episodes API for Season/Episode selector
app.get('/api/episodes', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const id = (req.query.id || '').trim();
  if (!id) return res.status(400).json({ error: 'Missing id param' });
  try {
    let targetId = id;
    if (!id.startsWith('tt') && !id.startsWith('tmdb:') && !id.startsWith('mediaklikk:') && !id.startsWith('netmozi:') && !id.startsWith('tvdb:')) {
      const seriesResults = await searchCatalog('series', id);
      const cleanQ = id.toLowerCase().trim();
      const best = (seriesResults || []).find(s => s.name.toLowerCase().includes(cleanQ)) || seriesResults?.[0];
      if (best && best.id) {
        targetId = best.id;
      }
    }
    const data = await getSeriesEpisodes(targetId);
    if (data) {
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
      return res.json(data);
    }
    res.json({ meta: null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function scoreSearchRelevance(itemTitle, query, itemId = '') {
  if (!itemTitle || !query) return 0;
  const normTitle = (itemTitle || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const normQuery = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  let baseScore = 0;
  if (normTitle === normQuery) baseScore = 1000;
  else if (normTitle.startsWith(normQuery)) baseScore = 500;
  else if (normTitle.includes(normQuery)) baseScore = 300;
  else {
    const cleanT = normTitle.replace(/[^a-z0-9]/g, '');
    const cleanQ = normQuery.replace(/[^a-z0-9]/g, '');
    if (cleanT === cleanQ) baseScore = 1000;
    else if (cleanT.includes(cleanQ)) baseScore = 850;
    else if (cleanQ.includes(cleanT)) baseScore = 750;
    else {
      let fusedBonus = 0;
      if (cleanQ.includes('hoho') && cleanT.includes('hoho')) fusedBonus += 300;
      if (cleanQ.includes('horgasz') && cleanT.includes('horgasz')) fusedBonus += 500;
      if (fusedBonus > 0) return fusedBonus;

      const queryWords = normQuery.split(/\s+/).filter(w => w.length > 1);
      if (queryWords.length === 0) return 0;

      let matchedWords = 0;
      for (const w of queryWords) {
        if (normTitle.includes(w)) matchedWords++;
      }

      if (matchedWords === queryWords.length) {
        baseScore = 200 + (matchedWords * 25);
      } else {
        baseScore = matchedWords * 10;
      }
    }
  }

  if (itemId && itemId.startsWith('tt')) {
    baseScore += 50;
  }

  return baseScore;
}

// 9. Search API for web landing page
app.get('/api/search', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=7200, stale-while-revalidate=86400');
  const query = req.query.q || '';
  const filterType = req.query.type;
  const sendCdnResults = (items) => {
    const cdnBase = getCdnPublicBaseUrl();
    return res.json({ results: cdnBase ? (items || []).map(m => rewriteMetaMediaUrls(m, cdnBase)) : items });
  };
  try {
    if (filterType === 'tv') {
      const results = await searchCatalog('tv', query);
      return sendCdnResults(results);
    }
    if (filterType === 'movie') {
      const results = await searchCatalog('movie', query);
      return sendCdnResults(results);
    }
    if (filterType === 'classics') {
      const results = await searchCatalog('series', query, 'hu-mediaklikk-classics');
      return sendCdnResults(results);
    }
    if (filterType === 'series') {
      const results = await searchCatalog('series', query);
      return sendCdnResults(results);
    }

    const [tvResults, movieResults, seriesResults] = await Promise.all([
      searchCatalog('tv', query),
      searchCatalog('movie', query),
      searchCatalog('series', query)
    ]);

    if (!query) {
      const topPicks = [
        tvResults.find(x => x.id === 'mediaklikk-live-m4'),
        seriesResults.find(x => x.id === 'tt0154077'),
        seriesResults.find(x => x.id === 'tt0861751'),
        movieResults.find(x => x.id === 'tt0179955'),
        movieResults.find(x => x.id === 'tt0121403'),
        seriesResults.find(x => x.id === 'tt0129719'),
        seriesResults.find(x => x.id === 'tt0056789'),
        tvResults.find(x => x.id === 'mediaklikk-live-m1'),
        movieResults.find(x => x.id === 'tt0131636'),
        seriesResults.find(x => x.id === 'tt8111088'),
        movieResults.find(x => x.id === 'tt0257290'),
        seriesResults.find(x => x.id === 'tt0136650'),
        tvResults.find(x => x.id === 'mediaklikk-live-duna'),
        tvResults.find(x => x.id === 'mediaklikk-live-m2'),
      ].filter(Boolean);

      const seen = new Set(topPicks.map(x => x.id));
      const combined = [...topPicks];
      for (const item of [...tvResults, ...seriesResults, ...movieResults]) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          combined.push(item);
        }
      }
      return sendCdnResults(combined);
    }

    const seen = new Set();
    const combined = [];
    for (const item of [...tvResults, ...seriesResults, ...movieResults]) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
    if (query) {
      combined.sort((a, b) => scoreSearchRelevance(b.name, query, b.id) - scoreSearchRelevance(a.name, query, a.id));
    }
    sendCdnResults(combined);
  } catch (err) {
    res.status(500).json({ error: err.message, results: [] });
  }
});


 // Nuvio local-plugin bridge: Vercel resolves the Hungarian episode and returns
 // only StreamRuby embed-page URLs. The Nuvio device fetches each embed page and
 // extracts its signed HLS URL locally, keeping CDN URL generation on-device.
 app.get('/api/nuvio/sorozatcc', async (req, res) => {
   res.setHeader('Access-Control-Allow-Origin', '*');
   res.setHeader('Cache-Control', 'no-store');
   const rawId = String(req.query.id || '').trim();
   const type = String(req.query.type || '').toLowerCase() === 'series' ||
     String(req.query.type || '').toLowerCase() === 'tv' ? 'series' : 'movie';
   const season = Math.max(1, parseInt(req.query.season, 10) || 1);
   const episode = Math.max(1, parseInt(req.query.episode, 10) || 1);
   if (!rawId || rawId.length > 100 || !/^(?:tt\d+|tmdb:\d+|tvdb:\d+)$/.test(rawId)) {
     return res.status(400).json({ error: 'Invalid media id', embeds: [] });
   }
   try {
     const mediaId = type === 'series' ? `${rawId}:${season}:${episode}` : rawId;
     const meta = await getMediaMeta(type, mediaId);
     if (!meta) return res.status(404).json({ error: 'Metadata not found', embeds: [] });
     meta.type = type;
     meta.season = type === 'series' ? season : null;
     meta.episode = type === 'series' ? episode : null;
     const embeds = await scrapeSorozatCCEmbeds(meta);
     return res.json({
       embeds,
       media: {
         title: meta.hungarianTitle || meta.englishTitle || '',
         season: meta.season || null,
         episode: meta.episode || null
       }
     });
   } catch (error) {
     console.warn('[Nuvio SorozatCC embed lookup]', error.message);
     return res.status(500).json({ error: 'Sorozat.cc lookup failed', embeds: [] });
   }
 });



// Nuvio Filminvázió plugin bridge: resolve metadata and return server-side Videa streams.
// A blocked or unavailable Filminvázió response returns no streams without affecting other providers.
app.get('/api/nuvio/filminvazio/meta', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const rawId = String(req.query.id || '').trim();
  const type = ['series', 'tv'].includes(String(req.query.type || '').toLowerCase()) ? 'series' : 'movie';
  const season = Math.max(1, parseInt(req.query.season, 10) || 1);
  const episode = Math.max(1, parseInt(req.query.episode, 10) || 1);
  if (!/^(?:tt\d+|tmdb:\d+|tvdb:\d+)$/.test(rawId)) {
    return res.status(400).json({ error: 'Invalid media id', media: null });
  }
  try {
    const mediaId = type === 'series' ? rawId + ':' + season + ':' + episode : rawId;
    const meta = await getMediaMeta(type, mediaId);
    if (!meta) return res.status(404).json({ error: 'Metadata not found', media: null });
    return res.json({ media: {
      type,
      hungarianTitle: meta.hungarianTitle || '',
      englishTitle: meta.englishTitle || '',
      title: meta.hungarianTitle || meta.englishTitle || '',
      year: meta.year || null,
      season: type === 'series' ? season : null,
      episode: type === 'series' ? episode : null,
      episodeTitle: meta.episodeTitle || ''
    }});
  } catch (error) {
    console.warn('[Nuvio Filminvázió metadata]', error.message);
    return res.status(500).json({ error: 'Metadata lookup failed', media: null });
  }
});


// Nuvio Filminvázió full server-side resolver. The device only requests the final streams.
app.get('/api/nuvio/filminvazio/streams', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const rawId = String(req.query.id || '').trim();
  const type = ['series', 'tv'].includes(String(req.query.type || '').toLowerCase()) ? 'series' : 'movie';
  const season = Math.max(1, parseInt(req.query.season, 10) || 1);
  const episode = Math.max(1, parseInt(req.query.episode, 10) || 1);
  if (!/^(?:tt\d+|tmdb:\d+|tvdb:\d+)$/.test(rawId)) {
    return res.status(400).json({ streams: [], error: 'Invalid media id' });
  }
  try {
    const mediaId = type === 'series' ? rawId + ':' + season + ':' + episode : rawId;
    const meta = await getMediaMeta(type, mediaId);
    if (!meta) return res.status(404).json({ streams: [], error: 'Metadata not found' });
    const { scrapeFilminvazio } = require('./src/scrapers/filminvazio');
    const requestMeta = { ...meta, type, season: type === 'series' ? season : null, episode: type === 'series' ? episode : null };
    const rawStreams = await scrapeFilminvazio(requestMeta);
    const streams = rankStreams(requestMeta, Array.isArray(rawStreams) ? rawStreams : []);
    return res.json({ streams });
  } catch (error) {
    console.warn('[Nuvio Filminvázió streams]', error.message);
    return res.status(500).json({ streams: [], error: 'Filminvazio lookup failed' });
  }
});

app.get('/api/nuvio/videa', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const code = String(req.query.code || '').trim();
  const fcode = String(req.query.fcode || '').trim();
  if ((!/^[A-Za-z0-9]{16}$/.test(code)) && (!/^[A-Za-z0-9._-]{1,128}$/.test(fcode))) {
    return res.status(400).json({ error: 'Invalid Videa code', streams: [] });
  }
  try {
    const data = code
      ? await extractVideaStreams(code)
      : await extractVideaFCodeStreams(fcode);
    const sources = Array.isArray(data?.sources) ? data.sources : [];
    const streams = sources.map(source => {
      const quality = source.height >= 1080 ? '1080p' : source.height >= 720 ? '720p' : source.height >= 480 ? '480p' : '360p';
      const minutes = source.duration ? Math.round(source.duration / 60) : 0;
      return {
        name: '[HU] Filminvázió → Videa ' + quality,
        title: (data.videoTitle || 'Videa') + '\n🇭🇺 Filminvázió • Videa • ' + quality + (minutes ? ' • ' + minutes + ' perc' : ''),
        url: source.url,
        quality,
        height: source.height,
        source: 'videa',
        yearVerified: true,
        behaviorHints: { bingeGroup: 'hu-filminvazio-videa-' + quality }
      };
    });
    return res.json({ streams, media: { title: data?.videoTitle || '' } });
  } catch (error) {
    console.warn('[Nuvio Filminvázió Videa resolve]', error.message);
    return res.status(502).json({ error: 'Videa resolution failed', streams: [] });
  }
});

// 10. Diagnostic & Live Test API for the web landing page
app.get('/api/test', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  let id = (req.query.id || 'tt0179955').trim();
  const typeParam = req.query.type;
  const reqSeason = req.query.season ? parseInt(req.query.season, 10) : null;
  const reqEpisode = req.query.episode ? parseInt(req.query.episode, 10) : null;
  const config = parseConfig(null, req.query);
  config.hostUrl = getHostUrl(req);
  config.clientIp = getClientIp(req);

  const startMs = Date.now();

  if (id.startsWith('mediaklikk-live-') || id.startsWith('onlinestream-live-')) {
    try {
      const liveResult = await handleStreamRequest('movie', id, config);
      return res.json({
        streams: liveResult.streams || [],
        queryId: id,
        durationMs: Date.now() - startMs
      });
    } catch (e) {
      return res.status(500).json({ error: e.message, streams: [] });
    }
  }

  let matchedItem = null;
  if (!id.startsWith('tt') && !id.startsWith('tmdb:') && !id.startsWith('mediaklikk:') && !id.startsWith('netmozi:') && !id.startsWith('tvdb:') && !id.startsWith('onlinestream-live-')) {
    try {
      const [movies, series] = await Promise.all([
        typeParam === 'series' ? Promise.resolve([]) : searchCatalog('movie', id),
        typeParam === 'movie' ? Promise.resolve([]) : searchCatalog('series', id)
      ]);
      const cleanId = id.toLowerCase().trim();
      const exactMovie = (movies || []).find(m => m.name.toLowerCase().includes(cleanId));
      const exactSeries = (series || []).find(s => s.name.toLowerCase().includes(cleanId));

      matchedItem = typeParam === 'series'
        ? (exactSeries || series?.[0])
        : typeParam === 'movie'
        ? (exactMovie || movies?.[0])
        : (exactMovie || exactSeries || movies?.[0] || series?.[0]);

      if (matchedItem) {
        id = matchedItem.id;
      }
    } catch (e) {}
  }

  if (id.startsWith('mediaklikk-live-') || id.startsWith('onlinestream-live-')) {
    try {
      const liveResult = await handleStreamRequest('movie', id, config);
      return res.json({
        streams: liveResult.streams || [],
        matchedItem,
        queryId: id,
        durationMs: Date.now() - startMs
      });
    } catch (e) {
      return res.status(500).json({ error: e.message, streams: [] });
    }
  }

  const isSeries = typeParam === 'series' ||
    (matchedItem && matchedItem.type === 'series') ||
    (id.includes(':') && !id.startsWith('mediaklikk:program:')) ||
    id.startsWith('mediaklikk:program:') ||
    id.startsWith('netmozi:series:');

  let seriesBaseId = null;
  let targetSeason = reqSeason || 1;
  let targetEpisode = reqEpisode || 1;

  if (isSeries) {
    if (id.startsWith('mediaklikk:program:')) {
      const parts = id.split(':');
      if (parts.length >= 5) {
        seriesBaseId = parts.slice(0, parts.length - 2).join(':');
        targetSeason = reqSeason || parseInt(parts[parts.length - 2], 10) || 1;
        targetEpisode = reqEpisode || parseInt(parts[parts.length - 1], 10) || 1;
      } else {
        seriesBaseId = id;
      }
      id = `${seriesBaseId}:${targetSeason}:${targetEpisode}`;
    } else if (id.startsWith('netmozi:series:')) {
      const parts = id.split(':');
      seriesBaseId = `netmozi:series:${parts[2]}`;
      if (parts.length >= 5 && /^\d+$/.test(parts[3]) && /^\d+$/.test(parts[4])) {
        targetSeason = reqSeason || parseInt(parts[3], 10) || 1;
        targetEpisode = reqEpisode || parseInt(parts[4], 10) || 1;
      }
      id = `${seriesBaseId}:${targetSeason}:${targetEpisode}`;
    } else if (id.startsWith('tt') || id.startsWith('tmdb:') || id.startsWith('tvdb:')) {
      const parts = id.split(':');
      seriesBaseId = parts[0];
      if (id.startsWith('tmdb:')) seriesBaseId = `tmdb:${parts[1]}`;
      if (id.startsWith('tvdb:')) seriesBaseId = `tvdb:${parts[1]}`;
      if (parts.length >= 3 && /^\d+$/.test(parts[parts.length - 2]) && /^\d+$/.test(parts[parts.length - 1])) {
        targetSeason = reqSeason || parseInt(parts[parts.length - 2], 10) || 1;
        targetEpisode = reqEpisode || parseInt(parts[parts.length - 1], 10) || 1;
      }
      id = `${seriesBaseId}:${targetSeason}:${targetEpisode}`;
    } else {
      seriesBaseId = id.split(':')[0];
      id = `${seriesBaseId}:${targetSeason}:${targetEpisode}`;
    }
  }

  const type = isSeries ? 'series' : (typeParam || 'movie');
  try {
    const [result, seriesMeta] = await Promise.all([
      handleStreamRequest(type, id, config),
      isSeries && seriesBaseId ? getSeriesEpisodes(seriesBaseId) : Promise.resolve(null)
    ]);
    const durationMs = Date.now() - startMs;
    const diagnosticMeta = await getMediaMeta(type, id);
    const seriesEpisodes = seriesMeta ? {
      id: seriesBaseId,
      name: seriesMeta.name,
      seasons: seriesMeta.seasons,
      currentSeason: targetSeason,
      currentEpisode: targetEpisode
    } : null;

    const sorozatCcHlsProbe = [];
    if (String(req.query.probe || '') === 'hls') {
      const candidate = (result.streams || []).find(stream =>
        stream.source === 'sorozatcc' && /streamruby\.com/i.test(stream.name || '')
      );
      if (candidate?.url) {
        const requestHeaders = candidate.behaviorHints?.proxyHeaders?.request || {};
        const urlInfo = (() => {
          try {
            const parsed = new URL(candidate.url);
            return { host: parsed.hostname, path: parsed.pathname, queryKeys: [...parsed.searchParams.keys()] };
          } catch { return { host: '', path: '', queryKeys: [] }; }
        })();
        const summarize = (response, bodyText = '') => ({
          status: response.status,
          contentType: response.headers?.get?.('content-type') || response.headers?.['content-type'] || '',
          server: response.headers?.get?.('server') || response.headers?.server || '',
          diagnosticHeaders: (() => {
            const source = response.headers;
            const names = ['www-authenticate', 'x-request-id', 'x-cache', 'x-served-by', 'via', 'cf-ray', 'retry-after'];
            return Object.fromEntries(names.map(name => {
              const value = source?.get?.(name) || source?.[name] || '';
              return [name, String(value).slice(0, 180)];
            }).filter(([, value]) => value));
          })(),
          bodyPreview: String(bodyText).replace(/https?:[/][/][^\s"'<>]+/gi, '[url]').replace(/([?&](?:token|auth|sig|signature|key|expires?|t|s)=)[^&"'\s]+/gi, '$1[redacted]').replace(/\s+/g, ' ').slice(0, 360),
          finalHost: (() => { try { return new URL(response.url || candidate.url).hostname; } catch { return ''; } })(),
        });
        const headers = { ...requestHeaders, Accept: '*/*' };
        const fetchStartedAt = Date.now();
        try {
          const response = await fetch(candidate.url, {
            method: 'GET',
            headers,
            redirect: 'follow',
            signal: AbortSignal.timeout(10000)
          });
          const body = await response.text();
          sorozatCcHlsProbe.push({
            client: 'native_fetch_same_invocation',
            elapsedMs: Date.now() - fetchStartedAt,
            ...summarize(response, body)
          });
        } catch (error) {
          sorozatCcHlsProbe.push({
            client: 'native_fetch_same_invocation',
            elapsedMs: Date.now() - fetchStartedAt,
            error: String(error.message || error).slice(0, 160)
          });
        }
        const rootRefererStartedAt = Date.now();
        try {
          const rootRefererResponse = await fetch(candidate.url, {
            method: 'GET',
            headers: { ...headers, Referer: 'https://streamruby.com/' },
            redirect: 'follow',
            signal: AbortSignal.timeout(10000)
          });
          await rootRefererResponse.body?.cancel().catch(() => {});
          sorozatCcHlsProbe.push({
            client: 'native_fetch_root_referer_same_invocation',
            elapsedMs: Date.now() - rootRefererStartedAt,
            ...summarize(rootRefererResponse)
          });
        } catch (error) {
          sorozatCcHlsProbe.push({
            client: 'native_fetch_root_referer_same_invocation',
            elapsedMs: Date.now() - rootRefererStartedAt,
            error: String(error.message || error).slice(0, 160)
          });
        }
        const tlsStartedAt = Date.now();
        try {
          const response = await cfRequest(candidate.url, {
            timeoutMs: 10000,
            headers
          });
          sorozatCcHlsProbe.push(response
            ? {
                client: 'custom_tls_same_invocation',
                elapsedMs: Date.now() - tlsStartedAt,
                status: response.status,
                contentType: response.headers?.['content-type'] || '',
                server: response.headers?.server || '',
                diagnosticHeaders: Object.fromEntries(['www-authenticate', 'x-request-id', 'x-cache', 'x-served-by', 'via', 'cf-ray', 'retry-after'].map(name => [name, String(response.headers?.[name] || '').slice(0, 180)]).filter(([, value]) => value)),
                bodyPreview: String(response.text || '').replace(/https?:[/][/][^\s"'<>]+/gi, '[url]').replace(/([?&](?:token|auth|sig|signature|key|expires?|t|s)=)[^&"'\s]+/gi, '$1[redacted]').replace(/\s+/g, ' ').slice(0, 360),
                finalHost: (() => { try { return new URL(response.finalUrl || candidate.url).hostname; } catch { return ''; } })(),
              }
            : {
                client: 'custom_tls_same_invocation',
                elapsedMs: Date.now() - tlsStartedAt,
                error: 'request_failed_or_timeout'
              });
        } catch (error) {
          sorozatCcHlsProbe.push({
            client: 'custom_tls_same_invocation',
            elapsedMs: Date.now() - tlsStartedAt,
            error: String(error.message || error).slice(0, 160)
          });
        }
        sorozatCcHlsProbe.unshift({
          source: candidate.name,
          hlsHost: urlInfo.host,
          hlsPath: urlInfo.path,
          hlsQueryKeys: urlInfo.queryKeys,
          headers: {
            referer: Boolean(requestHeaders.Referer),
            origin: Boolean(requestHeaders.Origin),
            userAgent: Boolean(requestHeaders['User-Agent']),
            cookie: Boolean(requestHeaders.Cookie)
          }
        });
      } else {
        sorozatCcHlsProbe.push({ error: 'No StreamRuby stream was resolved' });
      }
    }

    res.json({
      ...result,
      sorozatCcHlsProbe: sorozatCcHlsProbe.length ? sorozatCcHlsProbe : undefined,
      sorozatCcDebug: getLastSorozatCcDebug(),
      queryId: id,
      matchedItem,
      seriesEpisodes,
      diagnosticMeta: diagnosticMeta ? {
        hungarianTitle: diagnosticMeta.hungarianTitle || '',
        englishTitle: diagnosticMeta.englishTitle || '',
        year: diagnosticMeta.year || '',
        season: diagnosticMeta.season || null,
        episode: diagnosticMeta.episode || null,
        episodeTitle: diagnosticMeta.episodeTitle || '',
        searchQueries: generateSearchQueries(diagnosticMeta)
      } : null,
      durationMs
    });
  } catch (err) {
    res.status(500).json({ error: err.message, streams: [] });
  }
});

// Videa first-page search probe.
app.get('/api/videa-search-diagnostic', async (req, res) => {
  const term = String(req.query.q || 'RenivideoA siló 1. évad 1. rész');
  try {
    const url = 'https://videa.hu/kereses/' + encodeURIComponent(term);
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'hu-HU,hu;q=0.9' }, signal: AbortSignal.timeout(7000) });
    const html = await r.text();
    const ids = [...html.matchAll(/data-item-id=["']([^"']+)["']/gi)].map(m => m[1]);
    const cards = html.split('<h2 class="title">').slice(1);
    const titles = cards.map(card => card.split('</h2>')[0].split('>').slice(1).join('>').split('<')[0].trim()).filter(Boolean);
    const hrefs = cards.map(card => (card.match(/href="([^"]+)"/) || [])[1] || '').filter(Boolean);
    const cacheId = (html.match(/data-cache-id=["']([^"']*)["']/i) || [])[1] || term;
    const sort = (html.match(/data-sort=["']([^"']*)["']/i) || [])[1] || '0';
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ status:r.status, url, cacheId, sort, itemCount:ids.length, lastItemId:ids[ids.length-1] || '', ids, titles, hrefs });
  } catch (e) { return res.status(500).json({error:e.message}); }
});

// Videa video/profile page inspection.
app.get('/api/videa-page-diagnostic', async (req, res) => {
  const path = String(req.query.p || req.query.urlPath || req.query.path || '/videok/film-animacio/renivideoa-csaszarne-2.-evad-1.-d78MO3mcZRZ2nz3K');
  if (!(path.startsWith('/videok/') || path.startsWith('/tagok/'))) return res.status(400).json({error:'Invalid path', path});
  try {
    const url = 'https://videa.hu' + path;
    const r = await fetch(url, {headers:{'User-Agent':'Mozilla/5.0'},signal:AbortSignal.timeout(7000)});
    const html = await r.text();
    const titlePart = (html.split('<title')[1] || '').split('</title>')[0] || '';
    const title = titlePart.slice(titlePart.indexOf('>') + 1);
    const allLinks = [...html.matchAll(/href=["']([^"']+)["']/gi)].map(m=>m[1]);
    const links = allLinks.filter(x=>/tagok|feltolt|channel|profil/i.test(x)).slice(0,40);
    const videoLinks = [...new Set(allLinks.filter(x=>/\/videok\//i.test(x)))].slice(0,100);
    const siloMatches = [...html.matchAll(/.{0,100}(?:siló|silo).{0,160}/gi)].map(m=>m[0].replace(/<[^>]+>/g,' ').replace(/\\s+/g,' ').trim()).slice(0,30);
    const og = [...html.matchAll(/<meta[^>]+(?:property|name)=["'](og:[^"']+|author)["'][^>]+content=["']([^"']+)["']/gi)].map(m=>({key:m[1],value:m[2]}));
    return res.json({status:r.status,url:r.url,title:title.replace(/<[^>]+>/g,'').trim(),links,videoLinks,siloMatches:siloMatches,og,htmlLength:html.length,preview:html.slice(0,1500)});
  } catch(e) { return res.status(500).json({error:e.message}); }
});

// Videa lazy-search request probe (kept separate to fit serverless duration).
app.get('/api/videa-lazy-diagnostic', async (req, res) => {
  const term = String(req.query.q || 'RenivideoA siló 1. évad 1. rész');
  const cacheId = String(req.query.cacheId || term);
  const lastItemId = String(req.query.lastItemId || '');
  const itemCount = Number(req.query.itemCount || 12);
  const sort = String(req.query.sort || '0');
  const url = 'https://videa.hu/lazy/kereses/' + encodeURIComponent(term)
    + '?cacheId=' + encodeURIComponent(cacheId)
    + '&lastItemId=' + encodeURIComponent(lastItemId)
    + '&itemCount=' + itemCount
    + '&sort=' + encodeURIComponent(sort);
  try {
    const r = await fetch(url, { headers: {
      'User-Agent': 'Mozilla/5.0',
      'X-Requested-With': 'XMLHttpRequest',
      'Referer': 'https://videa.hu/kereses/' + encodeURIComponent(term),
      'Accept': 'text/html, */*; q=0.01'
    }, signal: AbortSignal.timeout(8000) });
    const body = await r.text();
    const ids = [...body.matchAll(/data-item-id=["']([^"']+)["']/gi)].map(m => m[1]);
    const cards = body.split('<h2 class="title">').slice(1);
    const titles = cards.map(card => card.split('</h2>')[0].split('>').slice(1).join('>').split('<')[0].trim()).filter(Boolean);
    const hrefs = cards.map(card => (card.match(/href="([^"]+)"/) || [])[1] || '').filter(Boolean);
    return res.json({ status:r.status, url, length:body.length, ids, titles, hrefs, preview:body.slice(0,1200) });
  } catch (e) { return res.status(500).json({error:e.message}); }
});

// 11. Provider Diagnostic / Tester Endpoint
app.get('/api/provider-test', async (req, res) => {
  const providerId = (req.query.provider || '').toLowerCase().trim();
  const rawTitle = (req.query.title || 'Macskafogó').trim();
  const rawId = (req.query.id || '').trim();
  const type = req.query.type || 'movie';
  const season = req.query.season ? parseInt(req.query.season, 10) : null;
  const episode = req.query.episode ? parseInt(req.query.episode, 10) : null;
  const clientIp = getClientIp(req);

  const scraper = ALL_SCRAPERS.find(s => s.id === providerId);
  if (!scraper) {
    return res.status(400).json({
      ok: false,
      error: `Ismeretlen szolgáltató: ${providerId}`,
      available: ALL_SCRAPERS.map(s => s.id)
    });
  }

  const t0 = Date.now();
  try {
    const meta = rawId
      ? await getMediaMeta(type, rawId)
      : {
          hungarianTitle: rawTitle,
          englishTitle: rawTitle,
          searchTitles: [rawTitle],
          type,
          season,
          episode
        };
    if (!meta) throw new Error('A metaadat nem oldható fel.');
    // The provider-test endpoint receives episode coordinates separately from the IMDb ID.
    // getMediaMeta resolves the show metadata only, so preserve the requested episode here.
    meta.type = type;
    if (type === 'series') {
      if (season !== null) meta.season = season;
      if (episode !== null) meta.episode = episode;
    }
    meta.hostUrl = getHostUrl(req);
    meta.clientIp = clientIp;
    meta.diagnostics = req.query.debug === '1' ? [] : null;

    const streams = await Promise.race([
      scraper.fn(meta),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Időtúllépés (15s)')), 15000))
    ]);

    const durationMs = Date.now() - t0;
    res.json({
      ok: true,
      provider: scraper.id,
      name: scraper.name,
      title: rawId ? (meta.hungarianTitle || rawTitle) : rawTitle,
      diagnosticMeta: rawId ? {
        hungarianTitle: meta.hungarianTitle || '',
        englishTitle: meta.englishTitle || '',
        year: meta.year || '',
        season: meta.season || null,
        episode: meta.episode || null,
        episodeTitle: meta.episodeTitle || '',
        searchQueries: generateSearchQueries(meta)
      } : null,
      count: (streams || []).length,
      durationMs,
      streams: streams || [],
      ...(Array.isArray(meta.diagnostics) ? { diagnostics: meta.diagnostics } : {})
    });
  } catch (err) {
    const durationMs = Date.now() - t0;
    res.json({
      ok: false,
      provider: scraper.id,
      name: scraper.name,
      title: rawTitle,
      count: 0,
      durationMs,
      error: err.message,
      streams: []
    });
  }
});

// Runtime & Migration Metadata API (used by configurator & /uj-link migration page)
app.get('/api/runtime-info', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const cfg = parseConfig(null, req.query);
  cfg.hostUrl = getHostUrl(req);
  if (cfg.previewMigration) {
    res.setHeader('Cache-Control', 'no-store');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
  }
  res.json(getRuntimeNoticeMeta(cfg));
});

// Static Migration & Ko-fi TV QR Pages
app.get(['/uj-link', '/uj-link.html'], (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, follow');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800');
  res.sendFile(path.join(__dirname, 'public', 'uj-link.html'));
});

app.get(['/tamogatas', '/tamogatas.html'], (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800');
  res.sendFile(path.join(__dirname, 'public', 'tamogatas.html'));
});

// SEO: robots.txt & sitemap.xml for private / custom self-hosted deployments
app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
  if (isVercelRequest(req)) {
    return res.send('User-agent: *\nDisallow: /\n');
  }
  const hostUrl = getHostUrl(req);
  res.send(`User-agent: *\nAllow: /\n\nSitemap: ${hostUrl}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
  if (isVercelRequest(req)) {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
  }
  const hostUrl = getHostUrl(req);
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${hostUrl}/</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${hostUrl}/configure</loc>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
</urlset>
`);
});

// Private Usage Statistics Dashboard & JSON API (/api/stats)
app.get('/api/stats', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (!isAuthorizedStatsRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized (invalid or missing STATS_KEY)' });
  }

  try {
    const snapshot = await getStatsSnapshot();
    const wantsHtml = req.query.format === 'html' || (req.query.format !== 'json' && String(req.headers.accept || '').includes('text/html'));
    if (wantsHtml) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(renderStatsHtml(snapshot, String(req.query.key || '')));
    }
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Download full anonymous stats backup JSON
app.get('/api/stats/backup', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (!isAuthorizedStatsRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized (invalid or missing STATS_KEY)' });
  }

  const backup = exportStatsBackup();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nuvio-stats-backup-${backup.dayKey}.json"`);
  res.send(JSON.stringify(backup, null, 2));
});

// Restore previously saved stats backup JSON (strictly requires configured STATS_KEY)
app.post('/api/stats/import', express.json({ limit: '512kb' }), (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  const configuredKey = String(process.env.STATS_KEY || '').trim();
  if (!configuredKey) {
    return res.status(403).json({ error: 'Set STATS_KEY environment variable before importing stats backups' });
  }
  if (!isAuthorizedStatsRequest(req)) {
    return res.status(401).json({ error: 'Unauthorized (invalid STATS_KEY)' });
  }

  try {
    const restored = importStatsBackup(req.body);
    res.json(restored);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    version: pkg.version || '2.7.0',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

let cachedIndexHtml = null;
function sendConfiguratorHtml(req, res) {
  if (!cachedIndexHtml) {
    cachedIndexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  }
  const prefix = req._privatePrefix || '';
  if (!prefix) {
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800');
    return res.type('html').send(cachedIndexHtml);
  }
  res.setHeader('Cache-Control', 'private, no-store');
  const rewritten = cachedIndexHtml.replace(
    /(href|src)="\/(logo\.svg|logo\.png|favicon\.ico|configure|playlist\.xspf|playlist\.m3u|live_stream_speed_benchmark\.xlsx|live_tv_1080p_audit\.xlsx)/g,
    `$1="${prefix}/$2`
  );
  return res.type('html').send(rewritten);
}

// Configure & Index Routes
app.get(['/configure', '/:config/configure'], (req, res) => {
  return sendConfiguratorHtml(req, res);
});

// Catch-all route to serve index.html for root
app.get('/', (req, res) => {
  return sendConfiguratorHtml(req, res);
});

if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`\n======================================================`);
    console.log(`🚀 Nuvio & Stremio Hungarian Addon is running!`);
    console.log(`📡 Local Port: http://localhost:${PORT}`);
    console.log(`📋 Manifest URL: http://localhost:${PORT}/manifest.json`);
    console.log(`⚙️ Configurator: http://localhost:${PORT}/configure`);
    console.log(`======================================================\n`);
  });

  const shutdown = (signal) => {
    console.log(`\n[Server] ${signal} received, closing HTTP server...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = app;

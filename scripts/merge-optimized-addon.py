#!/usr/bin/env python3
from pathlib import Path
import subprocess
import sys

def run(args, check=True):
    print("$ " + " ".join(args), flush=True)
    return subprocess.run(args, check=check)

def replace_once(path, old, new):
    p = Path(path)
    text = p.read_text()
    count = text.count(old)
    if count != 1:
        raise RuntimeError(f"{path}: expected one target block, found {count}")
    p.write_text(text.replace(old, new, 1))

run(["git", "fetch", "origin", "main", "feature/filminvazio-dooplayer", "fix/netmozi-vercel-hosters", "test"])
run(["git", "config", "user.name", "github-actions[bot]"])
run(["git", "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"])
run(["git", "checkout", "-B", "merge/optimized-magyar-addon", "origin/main"])

# Filminvázió DooPlayer + episode-title search branch (includes the StreamRuby resolver).
run(["git", "merge", "--no-ff", "--no-commit", "origin/feature/filminvazio-dooplayer"])
run(["git", "commit", "-m", "Merge Filminvazio DooPlayer and episode-title search improvements"])

# Videa/NetMozi branch. Resolve the intentional cache and title-match overlaps by preserving both fixes.
run(["git", "merge", "--no-ff", "--no-commit", "origin/fix/netmozi-vercel-hosters"], check=False)

replace_once(
    "server.js",
    """<<<<<<< HEAD
    const hasSignedSorozatCcStreams = cleanStreams.some(stream => stream.source === 'sorozatcc');
    if (config.previewMigration || hasSignedSorozatCcStreams) {
      // Signed hoster URLs must never be retained by browser or CDN caches.
=======
    if (config.previewMigration || hasEphemeralDMDAMediaStream) {
      // Byse HLS URLs are signed and must be regenerated for each stream request.
      // Caching this JSON response can make Nuvio receive an invalid CDN URL and HTTP 404.
>>>>>>> origin/fix/netmozi-vercel-hosters
""",
    """    const hasSignedSorozatCcStreams = cleanStreams.some(stream => stream.source === 'sorozatcc');
    if (config.previewMigration || hasSignedSorozatCcStreams || hasEphemeralDMDAMediaStream) {
      // Signed Sorozat.cc and DMDAMedia Byse URLs must never be retained by browser or CDN caches.
"""
)
replace_once(
    "server.js",
    """<<<<<<< HEAD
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
    meta.hostUrl = getHostUrl(req);
    meta.clientIp = clientIp;
=======
    const meta = {
      hungarianTitle: rawTitle,
      englishTitle: rawTitle,
      searchTitles: [rawTitle],
      type,
      season,
      episode,
      hostUrl: getHostUrl(req),
      clientIp,
      diagnostics: req.query.debug === '1' ? [] : null
    };
>>>>>>> origin/fix/netmozi-vercel-hosters
""",
    """    const meta = rawId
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
    meta.hostUrl = getHostUrl(req);
    meta.clientIp = clientIp;
    meta.diagnostics = req.query.debug === '1' ? [] : null;
"""
)
replace_once(
    "src/addon.js",
    """<<<<<<< HEAD
  // Sorozat.cc stream URLs are signed and short-lived. Never reuse a cached
  // resolved URL for this source; resolve a fresh hoster URL on each request.
  const bypassVodCache = activeScrapers.some(scraper => scraper.id === 'sorozatcc');
  if (!bypassVodCache) {
    const cachedEntry = VOD_STREAM_CACHE.get(vodCacheKey);
    if (cachedEntry) {
=======
  const cachedEntry = VOD_STREAM_CACHE.get(vodCacheKey);
  if (cachedEntry) {
    // Byse HLS URLs are signed per request. Never reuse an old signed URL from the VOD cache.
    if (hasEphemeralDMDAMediaStream(cachedEntry.data?.streams)) {
      VOD_STREAM_CACHE.delete(vodCacheKey);
    } else {
>>>>>>> origin/fix/netmozi-vercel-hosters
""",
    """  // Sorozat.cc and DMDAMedia Byse stream URLs are signed and short-lived; never reuse cached URLs.
  const bypassVodCache = activeScrapers.some(scraper => scraper.id === 'sorozatcc');
  const cachedEntry = VOD_STREAM_CACHE.get(vodCacheKey);
  if (cachedEntry) {
    if (bypassVodCache || hasEphemeralDMDAMediaStream(cachedEntry.data?.streams)) {
      VOD_STREAM_CACHE.delete(vodCacheKey);
    } else {
"""
)
replace_once(
    "src/addon.js",
    """<<<<<<< HEAD
    if (!bypassVodCache) setVodCacheEntry(vodCacheKey, cleanResult);
=======
    // Signed Byse HLS URLs are single-request results; caching them can return CDN 404s.
    if (hasEphemeralDMDAMediaStream(uniqueStreams)) {
      VOD_STREAM_CACHE.delete(vodCacheKey);
    } else {
      setVodCacheEntry(vodCacheKey, cleanResult);
    }
>>>>>>> origin/fix/netmozi-vercel-hosters
""",
    """    // Do not cache short-lived signed Sorozat.cc or DMDAMedia Byse URLs.
    if (bypassVodCache || hasEphemeralDMDAMediaStream(uniqueStreams)) {
      VOD_STREAM_CACHE.delete(vodCacheKey);
    } else {
      setVodCacheEntry(vodCacheKey, cleanResult);
    }
"""
)
replace_once(
    "src/scrapers/videa.js",
    """<<<<<<< HEAD
  // Keep distinctive numeric parts of a title (e.g. "2099") from
  // matching an older or unrelated title that shares only its words.
  const targetNumericTokens = normTarget.match(/\\b\\d{2,4}\\b/g) || [];
  if (targetNumericTokens.some(token => !new RegExp('(?:^|\\\\s)' + token + '(?:\\\\s|$)').test(normCand))) {
    return false;
  }

=======
  // Preserve the sequel guard for movies: do not match an unnumbered title to a numbered sequel.
>>>>>>> origin/fix/netmozi-vercel-hosters
""",
    """  // Keep distinctive numeric parts of a title (e.g. "2099") from matching an older or unrelated title.
  const targetNumericTokens = normTarget.match(/\\b\\d{2,4}\\b/g) || [];
  if (targetNumericTokens.some(token => !new RegExp('(?:^|\\\\s)' + token + '(?:\\\\s|$)').test(normCand))) {
    return false;
  }

  // Preserve the sequel guard for movies: do not match an unnumbered title to a numbered sequel.
"""
)
run(["git", "add", "server.js", "src/addon.js", "src/scrapers/videa.js"])
run(["git", "commit", "-m", "Merge Videa HLS, NetMozi and signed-stream fixes"])

# Matching, OniAnime and live-TV improvements from the test branch.
run(["git", "merge", "--no-ff", "--no-commit", "origin/test"], check=False)
replace_once(
    "src/addon.js",
    """<<<<<<< HEAD
  let desc = 'Magyar szinkronos filmek, sorozatok, mesék és élő TV csatornák 1080p & 720p minőségben (MédiaKlikk 490+ műsor + Élő TV, Videa, Filminvázió, Indavideo, HDMozi, Filmvilág2, JobbMintATV, NetMozi, Filmezek, OnlineFilmek, DMDAMedia, MeseFilm, Videakid, Sorozatok.net).';
=======
  let desc = 'Magyar szinkronos filmek, sorozatok, mesék és élő TV csatornák 1080p & 720p minőségben (MédiaKlikk 490+ műsor + Élő TV, Videa, Indavideo, HDMozi, Filmvilág2, JobbMintATV, NetMozi, Filmezek, OnlineFilmek, DMDAMedia, MeseFilm, Videakid, Sorozatok.net, OniAnime).';
>>>>>>> origin/test
""",
    """  let desc = 'Magyar szinkronos filmek, sorozatok, mesék és élő TV csatornák 1080p & 720p minőségben (MédiaKlikk 490+ műsor + Élő TV, Videa, Filminvázió, Sorozat.cc, Indavideo, HDMozi, Filmvilág2, JobbMintATV, NetMozi, Filmezek, OnlineFilmek, DMDAMedia, MeseFilm, Videakid, Sorozatok.net, OniAnime).';
"""
)
run(["git", "add", "src/addon.js"])
run(["git", "commit", "-m", "Merge balanced matching, OniAnime and live TV improvements"])

# Remove the temporary public diagnostic endpoint; keep the actual OniAnime scraper.
p = Path("server.js")
s = p.read_text()
s = s.replace("const { getCatalogDiagnostics } = require('./src/scrapers/onianime');\n", "")
s = s.replace(
    "// Temporary safe diagnostic for the public OniAnime catalog connection.\n"
    "app.get('/api/onianime-debug', async (req, res) => {\n"
    "  res.setHeader('Cache-Control', 'no-store');\n"
    "  res.json(await getCatalogDiagnostics());\n"
    "});\n\n",
    ""
)
old_regex = r"if (!/^(?:tt\\d+|tmdb:\\d+|tvdb:\\d+)$/.test(rawId)) {"
new_regex = r"if (!/^(?:tt\d+|tmdb:\d+|tvdb:\d+)$/.test(rawId)) {"
if s.count(old_regex) != 1:
    raise RuntimeError("Filminvazio plugin ID regex was not the expected double-escaped version")
s = s.replace(old_regex, new_regex, 1)
s = s.replace(
    "// Nuvio Filminvázió local-scraper bridge: metadata lookup and Videa code resolution.\n"
    "// The Filminvázió pages are fetched by the Nuvio device so Cloudflare sees the\n"
    "// user's normal client connection; this server only resolves the Videa code.\n",
    "// Nuvio Filminvázió plugin bridge: resolve metadata and return server-side Videa streams.\n"
    "// A blocked or unavailable Filminvázió response returns no streams without affecting other providers.\n"
)
p.write_text(s)

# Expand verification to cover the film, both IDs and title search, local plugin manifest,
# local resolvers, and the signed-stream cache policy.
p = Path("scripts/verify.js")
s = p.read_text()
needle = "    if (!duneJson.streams?.length) fail('Dune Part Two returned 0 streams');\n"
if s.count(needle) != 1:
    raise RuntimeError("Could not locate Dune stream assertion")
s = s.replace(
    needle,
    needle
    + "    const interstellarJson = await fetch(base + '/stream/movie/tt0816692.json').then((r) => r.json());\n"
    + "    console.log('✅ Interstellar IMDb lookup: ' + (interstellarJson.streams?.length || 0) + ' streams');\n"
    + "    if (!interstellarJson.streams?.length) fail('Interstellar IMDb lookup returned 0 streams');\n",
    1
)
start = s.index("    const [boysJson, hohoJson] = await Promise.all([")
end = s.index("    // 9. Public Shutdown Lock", start)
new_block = """    const [boysJson, hohoJson, findYouImdbJson, findYouTmdbJson, findYouEnglishJson, findYouHungarianJson] = await Promise.all([
      fetch(base + '/stream/series/tt1190634:1:1.json').then((r) => r.json()),
      fetch(base + '/stream/series/tt0154077:1:1.json').then((r) => r.json()),
      fetch(base + '/stream/series/tt34771210:1:1.json').then((r) => r.json()),
      fetch(base + '/stream/series/tmdb:278178:1:1.json').then((r) => r.json()),
      fetch(base + '/stream/series/' + encodeURIComponent('title:I Will Find You:1:1') + '.json').then((r) => r.json()),
      fetch(base + '/stream/series/' + encodeURIComponent('title:Úgyis megtalállak:1:1') + '.json').then((r) => r.json())
    ]);
    const seriesMs = Date.now() - tSeriesStart;
    console.log('✅ Series in ' + seriesMs + 'ms: The Boys S01E01=' + (boysJson.streams?.length || 0) + ', A nagy ho-ho-ho-horgász S01E01=' + (hohoJson.streams?.length || 0));
    if (!boysJson.streams?.length) fail('The Boys S01E01 returned 0 streams');
    if (!findYouImdbJson.streams?.length || !findYouTmdbJson.streams?.length) {
      fail('Úgyis megtalállak IMDb/TMDB ID lookup returned 0 streams');
    }
    const findYouStreams = [...(findYouEnglishJson.streams || []), ...(findYouHungarianJson.streams || [])];
    const findYouSources = new Set(findYouStreams.map((stream) => stream.source));
    console.log('✅ Úgyis megtalállak S01E01: IMDb=' + (findYouImdbJson.streams?.length || 0) + ', TMDB=' + (findYouTmdbJson.streams?.length || 0) + ', English-title=' + (findYouEnglishJson.streams?.length || 0) + ', Hungarian-title=' + (findYouHungarianJson.streams?.length || 0) + ' (' + [...findYouSources].join(', ') + ')');
    if (!findYouEnglishJson.streams?.length || !findYouHungarianJson.streams?.length) {
      fail('Úgyis megtalállak S01E01 title search failed for English or Hungarian title');
    }
    if (!findYouSources.has('netmozi') || !findYouSources.has('sorozatcc')) {
      fail('Úgyis megtalállak expected NetMozi and Sorozat.cc results, got ' + [...findYouSources].join(', '));
    }
    const [pluginManifestRes, sorozatccApiRes, filminvazioApiRes] = await Promise.all([
      fetch(base + '/nuvio/plugin/manifest.json'),
      fetch(base + '/api/nuvio/sorozatcc?id=tmdb%3A278178&type=series&season=1&episode=1'),
      fetch(base + '/api/nuvio/filminvazio/streams?id=tmdb%3A278178&type=series&season=1&episode=1')
    ]);
    const pluginManifest = await pluginManifestRes.json();
    const sorozatccApi = await sorozatccApiRes.json();
    const filminvazioApi = await filminvazioApiRes.json();
    const pluginIds = new Set((pluginManifest.scrapers || []).map((scraper) => scraper.id));
    if (!pluginIds.has('sorozatcc-local') || !pluginIds.has('filminvazio-local')) {
      fail('Unified Nuvio plugin manifest must include Sorozat.cc and Filminvázió local scrapers');
    }
    if (!sorozatccApi.embeds?.length) fail('Sorozat.cc local resolver returned 0 embeds');
    if (!Array.isArray(filminvazioApi.streams)) fail('Filminvázió resolver did not return a streams array');
    console.log('✅ Unified Nuvio plugin manifest: ' + pluginIds.size + ' scrapers; Sorozat.cc embeds=' + sorozatccApi.embeds.length + '; Filminvázió streams=' + filminvazioApi.streams.length);
    for (const stream of (boysJson.streams || []).slice(0, 4)) {
      console.log('   - [' + String(stream.name || '').split('\\\\n').join(' ') + '] -> ' + String(stream.url || stream.externalUrl || '').slice(0, 80) + '...');
    }

    // 8. Signed URLs must bypass cache; stable VOD sources should retain the 30m cache.
    const hasSignedStream = (duneJson.streams || []).some((stream) =>
      stream.source === 'sorozatcc' ||
      (stream.source === 'dmdamedia' && String(stream.url || '').includes('/proxy/byse'))
    );
    if (hasSignedStream && !duneCache.includes('no-store')) {
      fail('Signed Sorozat.cc/Byse streams must be no-store, got "' + duneCache + '"');
    }
    const stableCacheUrl = base + '/stream/movie/tt15239678.json?sources=videa,jobbmintatv,filmezek';
    const stableFirstRes = await fetch(stableCacheUrl);
    const stableFirstJson = await stableFirstRes.json();
    const stableCache = stableFirstRes.headers.get('cache-control') || '';
    if (!stableFirstJson.streams?.length) fail('Stable VOD cache test returned 0 streams');
    if (!stableCache.includes('s-maxage=1800')) {
      fail('Expected s-maxage=1800 for stable VOD sources, got "' + stableCache + '"');
    }
    const tCachedStart = Date.now();
    const stableCachedJson = await fetch(stableCacheUrl).then((r) => r.json());
    const cachedMs = Date.now() - tCachedStart;
    console.log('✅ 8. VOD Edge + In-Memory Cache: stable sources s-maxage=1800, second hit in ' + cachedMs + 'ms (' + (stableCachedJson.streams?.length || 0) + ' streams)');
    if (stableCachedJson.streams?.length !== stableFirstJson.streams?.length || cachedMs > 800) {
      fail('In-memory VOD cache miss or mismatch (' + cachedMs + 'ms, ' + (stableCachedJson.streams?.length || 0) + ' vs ' + (stableFirstJson.streams?.length || 0) + ')');
    }

"""
s = s[:start] + new_block + s[end:]
p.write_text(s)

run(["node", "--check", "server.js"])
run(["node", "--check", "src/addon.js"])
run(["node", "--check", "src/scrapers/videa.js"])
run(["node", "--check", "scripts/verify.js"])
run(["npm", "ci", "--no-audit", "--no-fund"])
run(["npm", "test"])
run(["git", "diff", "--check"])
run(["git", "add", "server.js", "scripts/verify.js"])
run(["git", "commit", "-m", "Fix Filminvazio plugin ID handling and verify merged sources"])
run(["git", "push", "origin", "HEAD:refs/heads/merge/optimized-magyar-addon"])
print("MERGE_BRANCH_PUSHED", flush=True)

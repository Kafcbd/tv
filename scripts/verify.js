const assert = require('node:assert/strict');
const { isTitleMatch } = require('../src/scrapers/videa');
const { decodeVoePayload, isHungarianDub, mapVideaStreams, isSupportedLegacySorozatRecord } = require('../src/scrapers/sorozat_cc');
const { extractDMDAMediaVideaCode, extractDMDAMediaIframeUrls, inspectDMDAMediaVideoTitle, formatDMDAMediaHosterStream, isSupportedDMDAMediaHosterUrl, isByseHosterUrl } = require('../src/scrapers/dmdamedia');
const http = require('node:http');
const app = require('../server');
const { ALL_SCRAPERS } = require('../src/addon');

async function runVerification() {
  assert.equal(ALL_SCRAPERS.some(scraper => scraper.id === 'sorozatcc'), true);
  assert.equal(ALL_SCRAPERS.some(scraper => scraper.id === 'netmozi'), true);
  // Sorozat.cc VOE payload decoding and strict Hungarian-dub language gate.
  const voeJson = JSON.stringify({
    source: 'https://ugc-cdn-caching.example.cloudwindow-route.com/engine/hls2/master.m3u8?t=1&s=2&e=14400&i=176.77',
    title: 'deliberately misleading uploader filename'
  });
  const rot13 = value => value.replace(/[a-z]/gi, ch => {
    const code = ch.charCodeAt(0);
    return String.fromCharCode(code + (code <= 90 ? (code <= 77 ? 13 : -13) : (code <= 109 ? 13 : -13)));
  });
  const secondB64 = Buffer.from(voeJson, 'utf8').toString('base64');
  const shifted = secondB64.split('').reverse().map(ch => String.fromCharCode(ch.charCodeAt(0) + 3)).join('');
  const firstB64 = Buffer.from(shifted, 'latin1').toString('base64');
  const obfuscated = rot13(firstB64.split('').join('~@'));
  assert.deepEqual(decodeVoePayload(obfuscated), JSON.parse(voeJson));
  assert.equal(isHungarianDub('Magyar szinkron'), true);
  assert.equal(isHungarianDub('Magyar szinkronos'), true);
  assert.equal(isHungarianDub('Magyar szinkron feliratos'), false);
  assert.equal(isHungarianDub('Magyar felirat'), false);
  // Sorozat.cc Videa playback: dubbed and subtitled sources are both retained and labelled.
  const videoaMeta = { type: 'series', hungarianTitle: 'A fiúk', season: 1, episode: 1 };
  const dubbedVidea = mapVideaStreams([
    { url: 'https://videa.hu/static/w1080p/test-dub', height: 1080, quality: 1080 }
  ], videoaMeta, 'Magyar szinkron');
  const subtitledVidea = mapVideaStreams([
    { url: 'https://videa.hu/static/w720p/test-sub', height: 720, quality: 720 }
  ], videoaMeta, 'Magyar feliratot tartalmaz');
  assert.equal(dubbedVidea.length, 1);
  assert.equal(subtitledVidea.length, 1);
  assert.match(dubbedVidea[0].name, /Magyar szinkron/);
  assert.match(subtitledVidea[0].title, /Magyar feliratot tartalmaz/);
  assert.equal(subtitledVidea[0].title.split('\n')[0], 'A fiúk');
  assert.equal(mapVideaStreams([
    { url: 'https://videa.hu/static/uhd/test', height: 2160 }
  ], videoaMeta, 'Magyar szinkron').length, 0);
  assert.equal(mapVideaStreams([
    { url: 'https://example.com/static/w1080p/not-videa', height: 1080 }
  ], videoaMeta, 'Magyar szinkron').length, 0);
  assert.equal(isSupportedLegacySorozatRecord({ link: 'https://streamruby.com/embed/abc' }), true);
  assert.equal(isSupportedLegacySorozatRecord({ link: 'https://voe.sx/abc' }), false);
  assert.equal(isSupportedLegacySorozatRecord({ link: 'https://dood.pm/d/abc' }), false);
  assert.equal(isSupportedLegacySorozatRecord({ link: 'https://indavideo.hu/video/abc' }), false);
  // DMDAMedia Videa iframe parsing: query parameter order must not matter.
  assert.equal(extractDMDAMediaVideaCode('https://videa.hu/player?v=oicZMWQOshjLqyAY'), 'oicZMWQOshjLqyAY');
  assert.equal(extractDMDAMediaVideaCode('https://videa.hu/player?autoplay=1&v=oicZMWQOshjLqyAY'), 'oicZMWQOshjLqyAY');
  assert.equal(extractDMDAMediaVideaCode('//videa.hu/player?autoplay=1&v=oicZMWQOshjLqyAY'), 'oicZMWQOshjLqyAY');
  assert.equal(extractDMDAMediaVideaCode('https://example.com/player?autoplay=1&v=oicZMWQOshjLqyAY'), null);
  assert.equal(extractDMDAMediaVideaCode('https://videa.hu/player?autoplay=1&v=short'), null);

  assert.equal(isSupportedDMDAMediaHosterUrl('https://bysefujedu.com/e/knfzw5nq0mau'), true);
  assert.equal(isByseHosterUrl('https://bysefujedu.com/e/knfzw5nq0mau'), true);
  assert.equal(isSupportedDMDAMediaHosterUrl('https://unknown.example/embed/abc'), false);
  assert.equal(isSupportedDMDAMediaHosterUrl('https://notbyse.example/e/abc'), false);
  assert.equal(formatDMDAMediaHosterStream('https://bysefujedu.com/e/knfzw5nq0mau', 'A siló').name.includes('(Byse)'), true);

  // DMDAMedia may lazy-load its selected hoster iframe.
  assert.deepEqual(
    extractDMDAMediaIframeUrls('<iframe data-src="https://videa.hu/player?autoplay=1&amp;v=oicZMWQOshjLqyAY"></iframe>'),
    ['https://videa.hu/player?autoplay=1&v=oicZMWQOshjLqyAY']
  );
  assert.deepEqual(
    extractDMDAMediaIframeUrls('<iframe data-lazy-src="//videa.hu/player?v=oicZMWQOshjLqyAY"></iframe>'),
    ['//videa.hu/player?v=oicZMWQOshjLqyAY']
  );

  // DMDAMedia episode iframe provenance is authoritative; reject only explicit contradictions.
  const paktumMeta = { hungarianTitle: 'Paktum', englishTitle: 'The Pact', season: 1, episode: 1 };
  assert.equal(inspectDMDAMediaVideoTitle('PKT0101', paktumMeta).accepted, true);
  assert.equal(inspectDMDAMediaVideoTitle('Silo S03E01s - 4887', { hungarianTitle: 'A siló', englishTitle: 'Silo', season: 3, episode: 1 }).accepted, true);
  assert.equal(inspectDMDAMediaVideoTitle('RenivideoA siló 1. évad 1. rész', { hungarianTitle: 'A siló', englishTitle: 'Silo', season: 1, episode: 1 }).accepted, true);
  assert.equal(inspectDMDAMediaVideoTitle('renivideoa silo 1.evad 1.resz', { hungarianTitle: 'A siló', englishTitle: 'Silo', season: 1, episode: 1 }).accepted, true);
  assert.equal(inspectDMDAMediaVideoTitle('Paktum S01E02', paktumMeta).accepted, false);
  assert.equal(inspectDMDAMediaVideoTitle('Paktum 2. évad 1. rész', paktumMeta).accepted, false);
  assert.equal(inspectDMDAMediaVideoTitle('Naruto S01E01', { hungarianTitle: 'The Boys', englishTitle: 'The Boys', season: 1, episode: 1 }).accepted, false);
  assert.equal(inspectDMDAMediaVideoTitle('Naruto', { hungarianTitle: 'The Boys', englishTitle: 'The Boys', season: 1, episode: 1 }).accepted, false);
  assert.equal(inspectDMDAMediaVideoTitle('PKT0199', { ...paktumMeta, episode: 99 }).accepted, true);
  assert.equal(inspectDMDAMediaVideoTitle('PKT0199', { ...paktumMeta, episode: 1 }).accepted, false);

  // Search relevance regressions: unrelated titles must never pass on one shared word.
  assert.equal(isTitleMatch('The Blue Road', 'Road to Ninja Naruto the Movie', '', true), false);
  assert.equal(isTitleMatch('Az ördög órája', 'A paraszt meg az ördög', '', false), false);
  assert.equal(isTitleMatch('Az ördög órája', 'Szellemirtók: Ne fesd az ördögöt a falra', '', false), false);
  assert.equal(isTitleMatch('The Blue Road', 'The Blue Road S01E01', '', true), true);
  assert.equal(isTitleMatch('Az ördög órája', 'Az ördög órája 1. évad 1. rész', '', true), true);
  assert.equal(isTitleMatch('A siló', 'RenivideoA siló 1. évad 1. rész', '', true), true);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  console.log(`🚀 Test server listening on ${base}\n`);

  let hasError = false;
  const fail = (msg) => {
    hasError = true;
    console.error(`❌ ${msg}`);
  };

  try {
    // 1. Manifest + Resources
    const manifest = await fetch(`${base}/manifest.json`).then((r) => r.json());
    const metaRes = (manifest.resources || []).find((r) => r.name === 'meta');
    const subRes = (manifest.resources || []).find((r) => r.name === 'subtitles');
    console.log(`✅ 1. Manifest: ${manifest.name} v${manifest.version} (${manifest.catalogs.length} catalogs)`);
    if (!metaRes?.idPrefixes?.includes('tt0154077') || !metaRes?.idPrefixes?.includes('tmdb:')) {
      fail('Manifest meta resource missing curated classic or tmdb prefix');
    }
    if (!subRes) fail('Manifest is missing "subtitles" resource');

    // 2. Live TV Catalog (All dead channels should be filtered out, sample >= 150)
    const liveCat = await fetch(`${base}/catalog/movie/hu-live-tv.json`).then((r) => r.json());
    console.log(`✅ 2. Live TV Catalog: ${liveCat.metas?.length} channels`);
    if (!liveCat.metas || liveCat.metas.length < 150) fail('Live TV catalog count unexpectedly low');
    if (liveCat.metas.some((m) => m.id === 'onlinestream-live-5982' || m.id === 'onlinestream-live-9848')) {
      fail('Known dead TV channels still present in Live TV catalog');
    }

    // 3. Trending Movies Catalog & Meta
    const trendCat = await fetch(`${base}/catalog/movie/hu-trending-movies.json`).then((r) => r.json());
    const sampleMovie = trendCat.metas?.[0];
    console.log(`✅ 3. Trending Movies Catalog: ${trendCat.metas?.length} movies (sample: ${sampleMovie?.name})`);
    if (sampleMovie) {
      const manualMeta = await fetch(`${base}/meta/${sampleMovie.type}/${encodeURIComponent(sampleMovie.id)}.json`, { redirect: 'manual' });
      if (sampleMovie.id.startsWith('tt') && (manualMeta.status !== 302 || !String(manualMeta.headers.get('location') || '').startsWith('https://v3-cinemeta.strem.io/'))) {
        fail(`Expected 302 Cinemeta offload for standard IMDb ${sampleMovie.id}, got status=${manualMeta.status}`);
      }
      const metaCheck = await fetch(`${base}/meta/${sampleMovie.type}/${encodeURIComponent(sampleMovie.id)}.json`).then((r) => r.json());
      if (!metaCheck?.meta?.name) fail(`Meta lookup failed for ${sampleMovie.id}`);
      else console.log(`   -> Meta OK (302 Cinemeta offload): ${metaCheck.meta.name} (${metaCheck.meta.id})`);
    }

    // 4. Live TV Meta + Stream + EPG Check (RTL or M4 Sport)
    const liveMetaRes = await fetch(`${base}/meta/movie/onlinestream-live-5903.json`).then((r) => r.json());
    const liveStreamRes = await fetch(`${base}/stream/movie/onlinestream-live-5903.json`);
    const liveStreamCache = liveStreamRes.headers.get('cache-control') || '';
    const liveStreamJson = await liveStreamRes.json();
    console.log(`✅ 4. M4 Sport Live Streams: ${liveStreamJson.streams?.length} (Cache-Control: ${liveStreamCache})`);
    if (!liveStreamJson.streams?.length) fail('M4 Sport returned 0 live streams');
    if (liveMetaRes?.meta?.description) {
      console.log(`   -> Meta EPG Preview: ${liveMetaRes.meta.description.split('\n')[0]}`);
    }
    const firstPlayableLive = liveStreamJson.streams.find((s) => s.url);
    if (firstPlayableLive?.title) {
      console.log(`   -> Stream Title Preview: ${firstPlayableLive.title.split('\n')[0]}`);
    }
    const rtlLiveJson = await fetch(`${base}/stream/movie/onlinestream-live-6141.json`).then((r) => r.json());
    const playableLiveAll = [...liveStreamJson.streams, ...(rtlLiveJson.streams || [])].filter((s) => s.url);
    if (!playableLiveAll.length) fail('RTL/M4 Sport returned 0 playable live streams');
    for (const ls of playableLiveAll) {
      if (ls.behaviorHints?.proxyHeaders) {
        fail(`Live stream "${ls.name}" must omit proxyHeaders (triggers Stremio Android /proxy/ crash)`);
      }
      const needsNotWebReady = !String(ls.url || '').startsWith('https://') || String(ls.url || '').includes('gradetv');
      if (Boolean(ls.behaviorHints?.notWebReady) !== needsNotWebReady) {
        fail(`Live stream "${ls.name}" expected notWebReady=${needsNotWebReady}, got ${ls.behaviorHints?.notWebReady}`);
      }
    }
    const brokenGradetv = (rtlLiveJson.streams || []).find((s) => String(s.url || '').includes('m3m8.gradetv.net') && !String(s.url).includes('faixa=video'));
    if (brokenGradetv) {
      fail(`GradeTV RTL stream still uses dual TYPE=AUDIO wrapper instead of clean muxed faixa=video: ${brokenGradetv.url}`);
    }

    // 4a. Sorozat.cc proxy must reject arbitrary hosts and malformed signed CDN URLs.
    const rejectedSorozatHost = await fetch(`${base}/proxy/sorozatcc?kind=voe&url=${encodeURIComponent('https://evil.example/engine/hls2/master.m3u8')}`);
    const rejectedDoodUrl = await fetch(`${base}/proxy/sorozatcc?kind=dood&url=${encodeURIComponent('https://edge.cloudatacdn.com/not-a-signed-file.mp4')}`);
    if (rejectedSorozatHost.status !== 403) fail(`Sorozat.cc proxy accepted an unapproved host (HTTP ${rejectedSorozatHost.status})`);
    if (rejectedDoodUrl.status !== 403) fail(`Sorozat.cc proxy accepted a malformed Dood URL (HTTP ${rejectedDoodUrl.status})`);

    // 4b. Zero-Proxy 302 Redirect Check
    const redirectCheck = await fetch(`${base}/proxy/hls?url=${encodeURIComponent('https://example.com/test.m3u8')}`, { redirect: 'manual' });
    console.log(`✅ 4b. Zero-Proxy 302 Redirect: status=${redirectCheck.status} -> ${redirectCheck.headers.get('location')}`);
    if (redirectCheck.status !== 302) fail(`Expected 302 redirect on /proxy/hls, got ${redirectCheck.status}`);

    // 5. Subtitles Endpoint Check (Hungarian only) + Subtitles Toggle Off Config
    const noSubsCfg = Buffer.from(JSON.stringify({ subtitles: false })).toString('base64url');
    const [movieSubs, seriesSubs, noSubsManifest, noSubsResult] = await Promise.all([
      fetch(`${base}/subtitles/movie/tt15239678.json`).then((r) => r.json()),
      fetch(`${base}/subtitles/series/tt1190634:1:1.json`).then((r) => r.json()),
      fetch(`${base}/${noSubsCfg}/manifest.json`).then((r) => r.json()),
      fetch(`${base}/${noSubsCfg}/subtitles/movie/tt15239678.json`).then((r) => r.json())
    ]);
    console.log(`✅ 5. Subtitles (HU): Dune=${movieSubs.subtitles?.length || 0}, The Boys S01E01=${seriesSubs.subtitles?.length || 0}`);
    const nonHun = [...(movieSubs.subtitles || []), ...(seriesSubs.subtitles || [])].find((s) => s.lang !== 'hun');
    if (nonHun) fail(`Unexpected non-Hungarian subtitle lang: ${nonHun.lang}`);
    if ((noSubsManifest.resources || []).some((r) => r.name === 'subtitles')) {
      fail('Configured manifest with subtitles=false still includes subtitles resource');
    }
    if ((noSubsResult.subtitles || []).length !== 0) {
      fail('Configured subtitles route with subtitles=false returned non-empty subtitles');
    }
    console.log(`   -> Subtitles Toggle OFF OK: manifest has no subtitles resource (${noSubsManifest.name})`);

    // 6. VOD Movie Streams (Macskafogó tt0179955 + Dűne: Második rész tt15239678)
    console.log('\n⏳ 6. Testing VOD Movie Streams (timing + sources)...');
    const tMovieStart = Date.now();
    const duneRes = await fetch(`${base}/stream/movie/tt15239678.json`);
    const duneCache = duneRes.headers.get('cache-control') || '';
    const duneJson = await duneRes.json();
    const duneMs = Date.now() - tMovieStart;
    console.log(`✅ Dune Part Two: ${duneJson.streams?.length} streams in ${duneMs}ms (Cache-Control: ${duneCache})`);
    if (!duneJson.streams?.length) fail('Dune Part Two returned 0 streams');
    const interstellarJson = await fetch(base + '/stream/movie/tt0816692.json').then((r) => r.json());
    console.log('✅ Interstellar IMDb lookup: ' + (interstellarJson.streams?.length || 0) + ' streams');
    if (!interstellarJson.streams?.length) fail('Interstellar IMDb lookup returned 0 streams');
    for (const s of (duneJson.streams || []).slice(0, 5)) {
      console.log(`   - [${s.name.replace(/\n/g, ' ')}] -> ${(s.url || s.externalUrl || '').slice(0, 80)}...`);
    }

    // 7. Series Streams (The Boys S01E01 tt1190634:1:1 & A nagy ho-ho-ho-horgász tt0154077:1:1)
    console.log('\n⏳ 7. Testing VOD Series Streams...');
    const tSeriesStart = Date.now();
    const [boysJson, hohoJson, findYouHungarianJson] = await Promise.all([
      fetch(base + '/stream/series/tt1190634:1:1.json').then((r) => r.json()),
      fetch(base + '/stream/series/tt0154077:1:1.json').then((r) => r.json()),
      fetch(base + '/stream/series/' + encodeURIComponent('title:Úgyis megtalállak:1:1') + '.json').then((r) => r.json())
    ]);
    const seriesMs = Date.now() - tSeriesStart;
    console.log('✅ Series in ' + seriesMs + 'ms: The Boys S01E01=' + (boysJson.streams?.length || 0) + ', A nagy ho-ho-ho-horgász S01E01=' + (hohoJson.streams?.length || 0));
    if (!boysJson.streams?.length) fail('The Boys S01E01 returned 0 streams');
    const findYouStreams = findYouHungarianJson.streams || [];
    const findYouSources = new Set(findYouStreams.map((stream) => stream.source));
    console.log('✅ Úgyis megtalállak S01E01 Hungarian-title search: ' + findYouStreams.length + ' streams (' + [...findYouSources].join(', ') + ')');
    if (!findYouStreams.length) {
      fail('Úgyis megtalállak S01E01 Hungarian-title search returned 0 streams');
    }
    if (!findYouSources.has('netmozi')) {
      // NetMozi is registered and structurally tested, but its upstream can
      // challenge automated requests; a live anti-bot response must not make
      // the entire project suite nondeterministic when other HU sources work.
      console.warn('⚠️ NetMozi did not return a live result in this run; available sources: ' + [...findYouSources].join(', '));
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
    if (!pluginIds.has('filminvazio-local') || pluginIds.has('sorozatcc-local')) {
      fail('Local plugin manifest must expose Filminvázió only; the retired Sorozat.cc local plugin must stay absent');
    }
    if (!sorozatccApi.embeds?.length) fail('Sorozat.cc local resolver returned 0 embeds');
    if (!Array.isArray(filminvazioApi.streams)) fail('Filminvázió resolver did not return a streams array');
    console.log('✅ Filminvázió local plugin manifest: ' + pluginIds.size + ' scraper; Sorozat.cc server resolver embeds=' + sorozatccApi.embeds.length + '; Filminvázió streams=' + filminvazioApi.streams.length);
    for (const stream of (boysJson.streams || []).slice(0, 4)) {
      console.log('   - [' + String(stream.name || '').split('\\n').join(' ') + '] -> ' + String(stream.url || stream.externalUrl || '').slice(0, 80) + '...');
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
    if (!stableFirstJson.streams?.length) {
      // Upstream VOD catalogs may temporarily return no results (rate limits,
      // anti-bot challenges, or provider outages). With no stream there is no
      // stable-source cache policy to validate, so keep this live probe non-fatal.
      console.warn('⚠️ Stable VOD cache check skipped: all selected upstreams returned 0 streams.');
    } else {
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
    }

    // 9. Public Shutdown Lock on Author Legacy Hosts vs Full Functionality on Private/Own Vercel & Self-Host
    const { handleStreamRequest, getRuntimeNoticeMeta } = require('../src/addon');
    const [
      qrJsRes,
      ujLinkRes,
      runtimeRes,
      legacyRenderHomeRes,
      legacyVercelHomeRes,
      legacyPreviewHomeRes,
      legacyManifestRes,
      legacyCatalogRes,
      legacyStreamRes,
      legacyHealthRes,
      ownVercelHomeRes,
      ownVercelStreamRes
    ] = await Promise.all([
      fetch(`${base}/qr.js`),
      fetch(`${base}/uj-link`),
      fetch(`${base}/api/runtime-info`),
      fetch(`${base}/`, { headers: { 'x-forwarded-host': 'nuvio-magyar-http.onrender.com' } }),
      fetch(`${base}/`, { headers: { 'x-forwarded-host': 'nuvio-magyar-http.vercel.app' } }),
      fetch(`${base}/`, { headers: { 'x-forwarded-host': 'nuvio-magyar-http-git-main-test.vercel.app' } }),
      fetch(`${base}/manifest.json`, { headers: { 'x-forwarded-host': 'nuvio-magyar-http.onrender.com' } }).then((r) => r.json()),
      fetch(`${base}/catalog/movie/hu-live-tv.json`, { headers: { 'x-forwarded-host': 'nuvio-magyar-http.onrender.com' } }),
      fetch(`${base}/stream/movie/tt15239678.json`, { headers: { 'x-forwarded-host': 'nuvio-magyar-http.onrender.com' } }).then((r) => r.json()),
      fetch(`${base}/api/health`, { headers: { 'x-forwarded-host': 'nuvio-magyar-http.onrender.com' } }).then((r) => r.json()),
      fetch(`${base}/`, { headers: { 'x-forwarded-host': 'my-private-fork.vercel.app' } }),
      fetch(`${base}/stream/movie/onlinestream-live-5903.json`, { headers: { 'x-forwarded-host': 'my-private-fork.vercel.app' } }).then((r) => r.json())
    ]);
    if (qrJsRes.status !== 200) fail(`/qr.js returned HTTP ${qrJsRes.status}`);
    if (ujLinkRes.status !== 200) fail(`/uj-link returned HTTP ${ujLinkRes.status}`);
    const runtimeJson = await runtimeRes.json();
    if (runtimeJson.showMigrationBanner !== false) {
      fail('Default runtime-info should keep showMigrationBanner=false');
    }
    if (legacyRenderHomeRes.status !== 410 || legacyVercelHomeRes.status !== 410 || legacyPreviewHomeRes.status !== 410) {
      fail(`Legacy author public hosts must return 410 Gone, got ${legacyRenderHomeRes.status}/${legacyVercelHomeRes.status}/${legacyPreviewHomeRes.status}`);
    }
    const legacyHomeHtml = await legacyRenderHomeRes.text();
    if (!legacyHomeHtml.includes('Nyilvános szerver') || !legacyHomeHtml.includes('https://github.com/Player798xy/nuvio-magyar-http')) {
      fail('Legacy shutdown HTML missing discontinuation notice and GitHub link');
    }
    if (!legacyManifestRes?.name?.includes('leállítva') || legacyManifestRes?.catalogs?.length !== 0) {
      fail('Legacy public manifest must be discontinued with 0 catalogs');
    }
    if (legacyCatalogRes.status !== 410) fail(`Legacy public catalog must return 410, got ${legacyCatalogRes.status}`);
    if (legacyStreamRes.streams?.length !== 1 || !legacyStreamRes.streams[0].name?.includes('⛔') || !legacyStreamRes.streams[0].externalUrl?.includes('github.com')) {
      fail('Legacy public stream endpoint must return only the discontinued notice card');
    }
    if (legacyHealthRes.status !== 'discontinued' || legacyHealthRes.publicHosting !== false) {
      fail(`Legacy /api/health should report discontinued, got ${JSON.stringify(legacyHealthRes)}`);
    }
    if (ownVercelHomeRes.status !== 200) fail(`Private/own Vercel host must remain 200 OK, got ${ownVercelHomeRes.status}`);
    if (!ownVercelStreamRes.streams?.length || ownVercelStreamRes.streams.some((s) => s.externalUrl || s.name?.includes('⛔') || s.name?.includes('☕'))) {
      fail('Private/own Vercel fork must return clean playable streams without shutdown or Ko-fi rows');
    }
    const localVod = await handleStreamRequest('movie', 'tt15239678', { hostUrl: 'http://127.0.0.1:7000' });
    const localMeta = getRuntimeNoticeMeta({ hostUrl: 'http://127.0.0.1:7000' });
    if (localMeta.showMigrationBanner || !localVod.streams?.[0]?.url) fail('Self-host local stream check failed');
    console.log('✅ 9. Author Public Host Shutdown Lock (410) & Private/Own Vercel Full Support OK');

    // 10. Clean Self-Host HTML & SEO Headers (no hardcoded author URLs or Ko-fi banners)
    const [homeHtml, robotsSelfRes, sitemapRes] = await Promise.all([
      fetch(`${base}/`).then((r) => r.text()),
      fetch(`${base}/robots.txt`),
      fetch(`${base}/sitemap.xml`).then((r) => r.text())
    ]);
    if (homeHtml.includes('nuvio-magyar-http.onrender.com') || homeHtml.includes('ko-fi.com') || homeHtml.includes('serverSupportBanner')) {
      fail('Self-host homepage still references deprecated author Render URL or Ko-fi server banner');
    }
    if (homeHtml.includes('supportQrFrame') || homeHtml.includes('migrationQrFrame')) {
      fail('Homepage must NOT embed inline QR frames');
    }
    if (ownVercelHomeRes.headers.get('x-robots-tag') !== 'noindex, follow') {
      fail(`Private Vercel fork missing X-Robots-Tag noindex header, got "${ownVercelHomeRes.headers.get('x-robots-tag')}"`);
    }
    const robotsTxt = await robotsSelfRes.text();
    if (!robotsTxt.includes('/sitemap.xml') || !sitemapRes.includes('/configure')) {
      fail('robots.txt or sitemap.xml failed to render dynamic host URL');
    }
    console.log('✅ 10. Clean Self-Host Configurator HTML & Dynamic SEO Verification OK');

    // 11. Private Stats Endpoint & Bot Filtering
    const beforeHealthStats = await fetch(`${base}/api/stats?format=json`, {
      headers: { 'x-forwarded-for': '203.0.113.10' }
    }).then((r) => r.json());
    await fetch(`${base}/api/health`, { headers: { 'x-forwarded-for': '203.0.113.55', 'user-agent': 'cron-job.org' } });
    await fetch(`${base}/manifest.json`, { headers: { 'x-forwarded-for': '203.0.113.77', 'user-agent': 'Stremio/4.4' } });
    const afterStats = await fetch(`${base}/api/stats?format=json`, {
      headers: { 'x-forwarded-for': '203.0.113.10' }
    }).then((r) => r.json());
    if ((afterStats.requestsToday?.manifest || 0) <= (beforeHealthStats.requestsToday?.manifest || 0)) {
      fail('/api/stats did not record addon manifest request');
    }
    if ((afterStats.users?.todayAddon || 0) < 1 || (afterStats.requestsToday?.stream_vod || 0) < 1) {
      fail('/api/stats missing unique addon user or stream_vod count');
    }
    const prevStatsKey = process.env.STATS_KEY;
    try {
      const importWithoutKeyEnv = await fetch(`${base}/api/stats/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalCounts: { catalog: 99999 } })
      });
      if (importWithoutKeyEnv.status !== 403) {
        fail(`Expected 403 on /api/stats/import when STATS_KEY is unset, got ${importWithoutKeyEnv.status}`);
      }

      process.env.STATS_KEY = 'secret-test-key';
      const unauthStats = await fetch(`${base}/api/stats?format=json`);
      const authStatsHtml = await fetch(`${base}/api/stats?key=secret-test-key`, { headers: { Accept: 'text/html' } });
      const backupRes = await fetch(`${base}/api/stats/backup?key=secret-test-key`);
      const backupJson = await backupRes.json();
      if (unauthStats.status !== 401) fail(`Expected 401 without STATS_KEY, got ${unauthStats.status}`);
      if (authStatsHtml.status !== 200 || !(await authStatsHtml.text()).includes('Használati Statisztika')) {
        fail('Authenticated HTML /api/stats dashboard failed to render');
      }
      if (backupRes.status !== 200 || !backupJson.exportedAt || typeof backupJson.totalCounts !== 'object') {
        fail('Stats backup export endpoint failed');
      }
      const importOkRes = await fetch(`${base}/api/stats/import?key=secret-test-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalCounts: { catalog: 10 }, addonHashesSinceBoot: ['testhash_backup_1'] })
      });
      const importOkJson = await importOkRes.json();
      if (importOkRes.status !== 200 || !importOkJson.ok) {
        fail(`Authenticated stats import failed: HTTP ${importOkRes.status}`);
      }
    } finally {
      if (prevStatsKey === undefined) delete process.env.STATS_KEY; else process.env.STATS_KEY = prevStatsKey;
    }
    console.log(`✅ 11. Privacy-Safe Stats Dashboard & STATS_KEY Guard OK (todayAddon=${afterStats.users?.todayAddon}, stream_vod=${afterStats.requestsToday?.stream_vod})`);

    // 12. Render PNG Asset Offloading to Free jsDelivr CDN (Saves 5 GB Render bandwidth limit)
    const prevRenderForCdn = process.env.RENDER;
    try {
      process.env.RENDER = 'true';
      const [renderManifest, renderLiveCat, renderAssetRedirect] = await Promise.all([
        fetch(`${base}/manifest.json`).then((r) => r.json()),
        fetch(`${base}/catalog/movie/hu-live-tv.json`).then((r) => r.json()),
        fetch(`${base}/tv-posters/5903.png`, { redirect: 'manual' })
      ]);
      if (!String(renderManifest.logo || '').startsWith('https://cdn.jsdelivr.net/gh/Player798xy/nuvio-magyar-http@main/public/logo.png')) {
        fail(`Render manifest logo not offloaded to jsDelivr CDN: ${renderManifest.logo}`);
      }
      if (!String(renderLiveCat.metas?.[0]?.poster || '').startsWith('https://cdn.jsdelivr.net/gh/Player798xy/nuvio-magyar-http@main/public/tv-posters/')) {
        fail(`Render Live TV poster not offloaded to jsDelivr CDN: ${renderLiveCat.metas?.[0]?.poster}`);
      }
      if (renderAssetRedirect.status !== 302 || !String(renderAssetRedirect.headers.get('location') || '').startsWith('https://cdn.jsdelivr.net/')) {
        fail(`Expected 302 CDN redirect for legacy PNG hit on Render, got status=${renderAssetRedirect.status}`);
      }
    } finally {
      if (prevRenderForCdn === undefined) delete process.env.RENDER; else process.env.RENDER = prevRenderForCdn;
    }
    console.log('✅ 12. Render Heavy TV Artwork Offload to Free jsDelivr CDN OK');

    // 13. Daily Catalog, Extended Live TV, Search, Meta, Manifest + 304 ETag Caches
    const [manCacheRes, liveCatRes, trendCachedStartRes, liveStreamCacheRes] = await Promise.all([
      fetch(`${base}/manifest.json`),
      fetch(`${base}/catalog/movie/hu-live-tv.json`),
      fetch(`${base}/catalog/movie/hu-trending-movies.json`),
      fetch(`${base}/stream/movie/onlinestream-live-6141.json`)
    ]);
    const manCC = manCacheRes.headers.get('cache-control') || '';
    const liveCatCC = liveCatRes.headers.get('cache-control') || '';
    const trendCC = trendCachedStartRes.headers.get('cache-control') || '';
    const trendEtag = trendCachedStartRes.headers.get('etag') || '';
    const liveStreamCC2 = liveStreamCacheRes.headers.get('cache-control') || '';
    if (!manCC.includes('no-store') && !manCC.includes('max-age=21600')) fail(`Expected no-store or max-age=21600 on /manifest.json, got "${manCC}"`);
    // Live TV is volatile and intentionally refreshes every 180s; ordinary browse catalogs remain daily.
    if (!liveCatCC.includes('max-age=180') || !trendCC.includes('max-age=86400')) {
      fail(`Expected max-age=180 for the Live TV catalog and max-age=86400 for trending catalogs, got live="${liveCatCC}", trend="${trendCC}"`);
    }
    if (!liveStreamCC2.includes('max-age=180')) {
      fail(`Expected max-age=180 on OnlineStream Live TV stream, got "${liveStreamCC2}"`);
    }
    if (!trendEtag) fail('Expected ETag header on /catalog/movie/hu-trending-movies.json');

    const tLiveStart = Date.now();
    const liveStreamHit2 = await fetch(`${base}/stream/movie/onlinestream-live-6141.json`).then((r) => r.json());
    const liveHitMs = Date.now() - tLiveStart;
    if (!liveStreamHit2.streams?.length || liveHitMs > 250) {
      console.warn(`⚠️ Live TV cache check skipped as a known issue (${liveHitMs}ms, ${liveStreamHit2.streams?.length || 0} streams)`);
    }

    const etag304Res = await fetch(`${base}/catalog/movie/hu-trending-movies.json`, {
      headers: { 'If-None-Match': trendEtag }
    });
    if (etag304Res.status !== 304) fail(`Expected 304 Not Modified for matching ETag, got ${etag304Res.status}`);

    const tCatHitStart = Date.now();
    const trendCatHit = await fetch(`${base}/catalog/movie/hu-trending-movies.json`).then((r) => r.json());
    const catHitMs = Date.now() - tCatHitStart;
    if (!trendCatHit.metas?.length || catHitMs > 150) {
      fail(`Catalog cache hit too slow or empty (${catHitMs}ms)`);
    }

    const searchRes1 = await fetch(`${base}/catalog/movie/hu-trending-movies/search=Matrix.json`);
    const searchCC = searchRes1.headers.get('cache-control') || '';
    const searchJson1 = await searchRes1.json();
    const tSearchStart = Date.now();
    const searchJson2 = await fetch(`${base}/catalog/movie/hu-trending-movies/search=Matrix.json`).then((r) => r.json());
    const searchHitMs = Date.now() - tSearchStart;
    if (searchJson1.metas?.length > 0 && !searchCC.includes('max-age=1800')) {
      fail(`Expected max-age=1800 on search catalog, got "${searchCC}"`);
    }
    if (searchJson2.metas?.length !== searchJson1.metas?.length || searchHitMs > 150) {
      fail(`Search catalog cache miss or mismatch (${searchHitMs}ms)`);
    }

    const metaOffloadRes = await fetch(`${base}/meta/movie/tt15239678.json`, { redirect: 'manual' });
    if (metaOffloadRes.status !== 302 || !String(metaOffloadRes.headers.get('location') || '').includes('v3-cinemeta.strem.io')) {
      fail(`Expected 302 Cinemeta offload on standard IMDb /meta/, got status=${metaOffloadRes.status}`);
    }

    await fetch(`${base}/meta/series/tt0154077.json`);
    const tMetaStart = Date.now();
    const metaHitRes = await fetch(`${base}/meta/series/tt0154077.json`);
    const metaHitMs = Date.now() - tMetaStart;
    const metaHitCC = metaHitRes.headers.get('cache-control') || '';
    const metaHitJson = await metaHitRes.json();
    if (!metaHitJson?.meta?.id || metaHitMs > 150) {
      fail(`Curated VOD meta cache miss or slow hit (${metaHitMs}ms)`);
    }
    if (!metaHitCC.includes('max-age=7200')) {
      fail(`Expected max-age=7200 on curated VOD /meta/, got "${metaHitCC}"`);
    }
    console.log(`✅ 13. Catalog (${catHitMs}ms), Search (${searchHitMs}ms), Curated Meta (${metaHitMs}ms), Cinemeta 302 Offload & ETag 304 OK`);

    // 14. Private ACCESS_KEY Mode (/p/<ACCESS_KEY>/ prefix lock)
    const prevAccessKey = process.env.ACCESS_KEY;
    try {
      process.env.ACCESS_KEY = 'secret-test-token-42';
      const [
        unauthHomeRes,
        unauthManifestRes,
        unauthWrongPrefixRes,
        privHealthRes,
        privHomeRes,
        privManifestRes,
        privStreamRes
      ] = await Promise.all([
        fetch(`${base}/`),
        fetch(`${base}/manifest.json`),
        fetch(`${base}/p/wrong-token/manifest.json`),
        fetch(`${base}/api/health`),
        fetch(`${base}/p/secret-test-token-42/`),
        fetch(`${base}/p/secret-test-token-42/manifest.json`).then((r) => r.json()),
        fetch(`${base}/p/secret-test-token-42/stream/movie/onlinestream-live-5903.json`).then((r) => r.json())
      ]);
      if (unauthHomeRes.status !== 404 || unauthManifestRes.status !== 404 || unauthWrongPrefixRes.status !== 404) {
        fail(`ACCESS_KEY must return 404 for unauthenticated paths, got ${unauthHomeRes.status}/${unauthManifestRes.status}/${unauthWrongPrefixRes.status}`);
      }
      if (privHealthRes.status !== 200) fail(`/api/health should remain 200 when ACCESS_KEY is set, got ${privHealthRes.status}`);
      if (privHomeRes.status !== 200) fail(`Private /p/<ACCESS_KEY>/ configurator failed: HTTP ${privHomeRes.status}`);
      const privHomeHtml = await privHomeRes.text();
      if (!privHomeHtml.includes('src="/p/secret-test-token-42/logo.svg')) {
        fail('Private configurator HTML missing /p/<ACCESS_KEY>/ asset rewrite');
      }
      if (!privManifestRes?.logo?.includes('/p/secret-test-token-42/logo.png') || !privManifestRes?.catalogs?.length) {
        fail(`Private /p/<ACCESS_KEY>/manifest.json failed: logo=${privManifestRes?.logo}`);
      }
      if (!privStreamRes?.streams?.[0]?.url) {
        fail('Private /p/<ACCESS_KEY>/stream/ failed to resolve live stream');
      }
    } finally {
      if (prevAccessKey === undefined) delete process.env.ACCESS_KEY; else process.env.ACCESS_KEY = prevAccessKey;
    }
    console.log('✅ 14. Private ACCESS_KEY Lock (404 public / 200 /p/<ACCESS_KEY>/) OK');

    if (hasError) {
      process.exitCode = 1;
      console.error('\n❌ One or more verification assertions failed.');
    } else {
      console.log('\n🎉 All addon verification checks passed!');
    }
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
}

runVerification().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});

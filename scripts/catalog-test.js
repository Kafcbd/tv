const assert = require('node:assert/strict');
const { getTmdbGenreId, getEnabledManifestCatalogs, STREAMING_PROVIDER_DEFINITIONS, normalizeStreamingCatalogIds, getStreamingCatalogSpec, buildStreamingDiscoverQuery } = require('../src/catalogs');
const { searchJobbMintAtv } = require('../src/catalog');
for (const [type, name, id] of [
  ['movie','Akció',28],['movie','Action',28],['movie','Sci-Fi',878],
  ['movie','Science Fiction',878],['movie','Thriller',53],['movie','Vígjáték',35],
  ['series','Akció',10759],['series','Sci-Fi',10765],['series','Thriller',80],
  ['series','Vígjáték',35],['series','Dráma',18],['movie','Horror',27]
]) assert.equal(getTmdbGenreId(type,name),id, `${type} ${name}`);
for (const [type, name, id] of [
  ['movie','Akció',28],['movie','Sci-Fi',878],['movie','Fantasy',14],['movie','Thriller',53],
  ['movie','Horror',27],['movie','Vígjáték',35],['movie','Animáció',16],['movie','Családi',10751],
  ['series','Akció',10759],['series','Sci-Fi',10765],['series','Fantasy',10765],['series','Thriller',80],
  ['series','Horror',10765],['series','Vígjáték',35],['series','Animáció',16],['series','Családi',10751]
]) assert.equal(getTmdbGenreId(type,name),id, `stream genre ${type} ${name}`);

const catalogs = getEnabledManifestCatalogs();
const searchable = catalogs.filter(c => c.extra?.some(e => e.name === 'search'));
assert.equal(searchable.length,1);
assert.equal(searchable[0].id,'hu-unified-search');
assert.equal(searchable[0].extra.find(e => e.name === 'search').isRequired,true);
assert.ok(catalogs.filter(c=>c.id!=='hu-unified-search').every(c=>!c.extra.some(e=>e.name==='search')));
const streamingCatalogs = catalogs.filter(c => c.id.startsWith('hu-stream-'));
assert.equal(STREAMING_PROVIDER_DEFINITIONS.length, 132, 'exactly 132 streaming catalog definitions');
assert.equal(streamingCatalogs.length, 132, 'all 132 streaming catalogs enabled by default');
const providers = [
  ['netflix',8],['max',1899],['disney',337],['skyshowtime',1773],['prime',119],['appletv',350]
];
const expectedGenres = [
  ['action','Akció'],['scifi','Sci-Fi'],['fantasy','Fantasy'],['thriller','Thriller'],
  ['horror','Horror'],['comedy','Vígjáték'],['animation','Animáció'],['family','Családi']
];
for (const [provider,providerId] of providers) {
  const providerCatalogs = streamingCatalogs.filter(c => c.id.startsWith(`hu-stream-${provider}-`));
  assert.equal(providerCatalogs.length,22,`${provider} must have 22 catalogs`);
  for (const [variant,type,nameSuffix] of [
    ['popular-movies','movie','Népszerű'],['popular-series','series','Népszerű'],
    ['new-movies','movie','Újdonságok'],['new-series','series','Újdonságok'],
    ['top-movies','movie','Top értékelésű'],['top-series','series','Top értékelésű']
  ]) {
    const id=`hu-stream-${provider}-${variant}`;
    const entry=providerCatalogs.find(c=>c.id===id);
    assert.ok(entry,`missing ${id}`);
    assert.equal(entry.type,type);
    assert.equal(entry.name,nameSuffix,`${id} tab label`);
    assert.ok(entry.extra.some(extra=>extra.name==='genre'));
    assert.equal(getStreamingCatalogSpec(id,type).providerId,providerId);
  }
  for (const [genreSlug,genreName] of expectedGenres) {
    for (const [suffix,type] of [['movies','movie'],['series','series']]) {
      const id=`hu-stream-${provider}-${genreSlug}-${suffix}`;
      const entry=providerCatalogs.find(c=>c.id===id);
      assert.ok(entry,`missing ${id}`);
      assert.equal(entry.type,type);
      assert.equal(entry.name,genreName,`${id} genre tab label`);
      assert.equal(getStreamingCatalogSpec(id,type).genre,genreName);
    }
  }
  const popularMovie=buildStreamingDiscoverQuery(`hu-stream-${provider}-popular-movies`,'movie',{today:'2026-12-08'});
  assert.equal(popularMovie.endpoint,'discover/movie');
  assert.equal(popularMovie.params.get('with_watch_providers'),String(providerId));
  assert.equal(popularMovie.params.get('watch_region'),'HU');
  assert.equal(popularMovie.params.get('language'),'hu-HU');
  assert.equal(popularMovie.params.get('include_adult'),'false');
  assert.equal(popularMovie.params.get('with_watch_monetization_types'),'flatrate','streaming catalogs must include subscription-only availability');
  // Every provider catalog (popular/new/top + all genre shelves) must use
  // discover and carry the exact HU subscription-provider constraints.
  for (const entry of providerCatalogs) {
    const query = buildStreamingDiscoverQuery(entry.id, entry.type, { today: '2026-12-08' });
    assert.ok(query, `missing discover query for ${entry.id}`);
    assert.equal(query.endpoint, entry.type === 'series' ? 'discover/tv' : 'discover/movie', entry.id);
    assert.equal(query.params.get('watch_region'), 'HU', entry.id);
    assert.equal(query.params.get('with_watch_providers'), String(providerId), entry.id);
    assert.equal(query.params.get('with_watch_monetization_types'), 'flatrate', entry.id);
    assert.equal(query.params.get('language'), 'hu-HU', entry.id);
    assert.ok(!query.endpoint.includes('trending') && !query.endpoint.includes('popular'), entry.id);
  }
  const popularSeries=buildStreamingDiscoverQuery(`hu-stream-${provider}-popular-series`,'series',{today:'2026-12-08'});
  assert.equal(popularSeries.endpoint,'discover/tv');
  assert.equal(popularSeries.params.get('vote_count.gte'),'15');
  const topMovie=buildStreamingDiscoverQuery(`hu-stream-${provider}-top-movies`,'movie',{today:'2026-12-08'});
  assert.equal(topMovie.params.get('sort_by'),'vote_average.desc');
  assert.equal(topMovie.params.get('vote_count.gte'),'300');
  const topSeries=buildStreamingDiscoverQuery(`hu-stream-${provider}-top-series`,'series',{today:'2026-12-08'});
  assert.equal(topSeries.params.get('vote_count.gte'),'150');
  const newMovie=buildStreamingDiscoverQuery(`hu-stream-${provider}-new-movies`,'movie',{today:'2026-12-08'});
  assert.equal(newMovie.params.get('primary_release_date.gte'),'2026-09-09');
  assert.equal(newMovie.params.get('primary_release_date.lte'),'2026-12-08');
  assert.equal(newMovie.params.get('vote_count.gte'),'5');
  const newSeries=buildStreamingDiscoverQuery(`hu-stream-${provider}-new-series`,'series',{today:'2026-12-08'});
  assert.equal(newSeries.params.get('first_air_date.gte'),'2026-09-09');
  assert.equal(newSeries.params.get('vote_count.gte'),'3');
  const genreMovie=buildStreamingDiscoverQuery(`hu-stream-${provider}-action-movies`,'movie',{today:'2026-12-08'});
  assert.equal(genreMovie.params.get('with_genres'),'28');
  const genreSeries=buildStreamingDiscoverQuery(`hu-stream-${provider}-action-series`,'series',{today:'2026-12-08'});
  assert.equal(genreSeries.params.get('with_genres'),'10759');
}
const expectedTabNames = ['Népszerű','Újdonságok','Top értékelésű','Akció','Sci-Fi','Fantasy','Thriller','Horror','Vígjáték','Animáció','Családi'];
for (const provider of providers.map(([slug]) => slug)) {
  const names = streamingCatalogs.filter(c => c.id.startsWith(`hu-stream-${provider}-`)).map(c => c.name);
  assert.equal(names.length,22);
  assert.deepEqual([...new Set(names)], expectedTabNames, `${provider} exposes only provider-neutral tab labels`);
}

assert.deepEqual(
  normalizeStreamingCatalogIds(['hu-stream-netflix','hu-stream-appletv']),
  ['hu-stream-netflix-popular-movies','hu-stream-appletv-popular-movies']
);
assert.equal(normalizeStreamingCatalogIds(['HU-STREAM-NETFLIX']).length,1);
for (const legacyId of [
  'hu-stream-netflix','hu-stream-max','hu-stream-disney',
  'hu-stream-skyshowtime','hu-stream-prime','hu-stream-appletv'
]) {
  assert.ok(getStreamingCatalogSpec(legacyId,'movie'), `legacy alias ${legacyId} remains supported`);
}


console.log('Catalog tests passed');

async function testLiveCatalogEpgEnrichment() {
  const { enrichLiveCatalogMetas } = require('../src/live_catalog_epg');
  const originals = [
    { id: 'channel-1', name: 'RTL', type: 'movie', poster: 'https://img/rtl.png', background: 'https://img/bg.png' },
    { id: 'channel-2', name: 'TV2', type: 'movie', poster: 'https://img/tv2.png', background: 'https://img/tv2-bg.png' }
  ];
  const started = [];
  const enriched = await enrichLiveCatalogMetas(originals, {
    timeoutMs: 100,
    getChannelEpg: async name => {
      started.push(name);
      if (name === 'RTL') return {
        current: { title: 'Barátok közt', startHm: '14:50', endHm: '15:25' },
        upcoming: [{ title: 'Magnum', startHm: '15:25', endHm: '16:10' }]
      };
      return null;
    },
    formatEpgStreamBanner: epg => `📺 Most: ${epg.current.title}\n⏭️ Következő: ${epg.upcoming[0].title}`
  });
  assert.deepEqual(started.sort(), ['RTL', 'TV2'], 'EPG lookups run for every channel');
  assert.equal(enriched[0].name, 'RTL • Barátok közt');
  assert.equal(enriched[0].releaseInfo, '14:50–15:25 • Köv: Magnum');
  assert.equal(enriched[0].description, '📺 Most: Barátok közt\n⏭️ Következő: Magnum');
  assert.equal(enriched[0].id, originals[0].id);
  assert.equal(enriched[0].poster, originals[0].poster);
  assert.equal(enriched[0].background, originals[0].background);
  assert.equal(enriched[1].name, 'TV2', 'missing EPG leaves the channel name unchanged');
  assert.equal(enriched[1].releaseInfo, undefined);
  assert.equal(enriched[1].description, undefined);

  const startedAt = Date.now();
  const timedOut = await enrichLiveCatalogMetas([originals[0]], {
    timeoutMs: 30,
    getChannelEpg: () => new Promise(() => {})
  });
  assert.ok(Date.now() - startedAt < 250, 'slow EPG lookup must not block catalog response');
  assert.equal(timedOut[0].name, 'RTL');
  console.log('Live catalog EPG enrichment tests passed');
}



async function testUnifiedSearchKeepsMovieAndSeriesResults() {
  const originalFetch = global.fetch;
  const calls = [];
  const response = (body, ok = true) => ({
    ok,
    arrayBuffer: async () => Buffer.from(body, 'utf8'),
    text: async () => body,
    json: async () => body
  });

  global.fetch = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes('/ajax.php?keres=matrix')) {
      return response(
        '<a href="https://jobbmintatv.org/film/matrix"><div>Matrix</div></a>' +
        '<a href="https://jobbmintatv.org/sorozat/matrix-series"><div>Matrix sorozat</div></a>'
      );
    }
    if (target === 'https://jobbmintatv.org/film/matrix') {
      return response('https://www.imdb.com/title/tt0133093/');
    }
    if (target === 'https://jobbmintatv.org/sorozat/matrix-series') {
      return response('https://www.imdb.com/title/tt1234567/');
    }
    if (target.endsWith('/meta/movie/tt0133093.json')) {
      return response({ meta: { id: 'tt0133093', type: 'movie', name: 'The Matrix' } });
    }
    if (target.endsWith('/meta/movie/tt1234567.json')) return response('', false);
    if (target.endsWith('/meta/series/tt1234567.json')) {
      return response({ meta: { id: 'tt1234567', type: 'series', name: 'Matrix sorozat' } });
    }
    return response('', false);
  };

  try {
    const results = await searchJobbMintAtv('matrix', 'all');
    assert.deepEqual(
      results.map(item => item.type).sort(),
      ['movie', 'series'],
      'unified search must retain both movie and series results'
    );
    assert.ok(results.some(item => item.id === 'tt0133093'));
    assert.ok(results.some(item => item.id === 'tt1234567'));
    assert.ok(calls.some(url => url.endsWith('/meta/series/tt1234567.json')));
    assert.ok(!calls.some(url => url.includes('/meta/all/')));
  } finally {
    global.fetch = originalFetch;
  }
}

testUnifiedSearchKeepsMovieAndSeriesResults()
  .then(() => console.log('Unified search test passed: search=matrix returns movie + series'))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });

testLiveCatalogEpgEnrichment().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

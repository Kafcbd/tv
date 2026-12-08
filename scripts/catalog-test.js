const assert = require('node:assert/strict');
const { getTmdbGenreId, getEnabledManifestCatalogs, STREAMING_PROVIDER_DEFINITIONS, normalizeStreamingCatalogIds, getStreamingCatalogSpec } = require('../src/catalogs');
const { searchJobbMintAtv } = require('../src/catalog');
for (const [type, name, id] of [
  ['movie','Akció',28],['movie','Action',28],['movie','Sci-Fi',878],
  ['movie','Science Fiction',878],['movie','Thriller',53],['movie','Vígjáték',35],
  ['series','Akció',10759],['series','Sci-Fi',10765],['series','Thriller',80],
  ['series','Vígjáték',35],['series','Dráma',18],['movie','Horror',27]
]) assert.equal(getTmdbGenreId(type,name),id, `${type} ${name}`);
const catalogs = getEnabledManifestCatalogs();
const searchable = catalogs.filter(c => c.extra?.some(e => e.name === 'search'));
assert.equal(searchable.length,1);
assert.equal(searchable[0].id,'hu-unified-search');
assert.equal(searchable[0].extra.find(e => e.name === 'search').isRequired,true);
assert.ok(catalogs.filter(c=>c.id!=='hu-unified-search').every(c=>!c.extra.some(e=>e.name==='search')));
const streamingCatalogs = catalogs.filter(c => c.id.startsWith('hu-stream-'));
assert.equal(STREAMING_PROVIDER_DEFINITIONS.length, 24, 'exactly 24 streaming catalog definitions');
assert.equal(streamingCatalogs.length, 24, 'all 24 streaming catalogs enabled by default');
for (const provider of ['netflix','max','disney','skyshowtime','prime','appletv']) {
  for (const [variant,type,nameSuffix] of [
    ['popular-movies','movie','Népszerű'],
    ['popular-series','series','Népszerű'],
    ['new-movies','movie','Újdonságok'],
    ['new-series','series','Újdonságok']
  ]) {
    const id = `hu-stream-${provider}-${variant}`;
    const entry = streamingCatalogs.find(c => c.id === id);
    assert.ok(entry, `missing ${id}`);
    assert.equal(entry.type,type);
    assert.ok(entry.name.endsWith(nameSuffix));
    assert.ok(entry.extra.some(extra => extra.name === 'genre'), `${id} must support genre`);
    assert.ok(getStreamingCatalogSpec(id,type));
  }
}
assert.deepEqual(
  normalizeStreamingCatalogIds(['hu-stream-netflix','hu-stream-appletv']),
  ['hu-stream-netflix-popular-movies','hu-stream-appletv-popular-movies']
);

console.log('Catalog tests passed');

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

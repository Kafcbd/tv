const assert = require('assert');
const { createMoviedriveAdapter, parseYear, parseVideoSources } = require('../src/adapters/moviedrive');

assert.strictEqual(parseYear('2021 - 2022'), 2021);
assert.deepStrictEqual(parseVideoSources("src: 'https:\\/\\/cdn.example/video.m3u8', size: 1080"), [
  { url: 'https://cdn.example/video.m3u8', title: '1080p', quality: 1080 }
]);

let searchCalls = 0;
const fetchMock = async (url) => {
  if (url.includes('req=search')) searchCalls += 1;
  if (url.includes('req=search')) return { ok: true, json: async () => ({
    0: { id: 12, title: 'Teszt Film', release: '2022', type: 'Film' },
    1: { id: 13, title: 'Teszt Sorozat', release: '2020', type: 'Sorozat' },
    oldal_max: 1
  }) };
  if (url.includes('req=details')) return { ok: true, json: async () => ({
    eps: { '1. évad': { '1': 'ep-1', '2': 'ep-2' } }
  }) };
  return { ok: true, text: async () => "src: 'https://cdn.example/video.mp4', size: 720" };
};

(async () => {
  const adapter = createMoviedriveAdapter(fetchMock);
  const results = await adapter.search({ titles: ['Teszt Film', 'Test Movie'] });
  assert.strictEqual(searchCalls, 2, 'every title alias must be searched');
  assert.strictEqual(results.length, 2);
  assert.strictEqual(results[0].year, 2022);
  assert.strictEqual(results[0].type, 'movie');
  const episodes = await adapter.episodes(results[1]);
  assert.deepStrictEqual(episodes.map(e => [e.season, e.episode]), [[1, 1], [1, 2]]);
  const streams = await adapter.sources(results[0], null);
  assert.strictEqual(streams[0].url, 'https://cdn.example/video.mp4');
  console.log('moviedrive adapter tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

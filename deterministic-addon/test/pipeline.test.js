const assert = require('assert');
const { runSource } = require('../src/pipeline');

(async () => {
  const demo = {
    id: 'demo-public-source',
    async search() {
      return [
        { id: 'a', titles: ['Teszt Film'], year: 2022, type: 'movie' },
        { id: 'b', titles: ['Teszt Film'], year: 2021, type: 'movie' }
      ];
    },
    async episodes() { return []; },
    async sources(candidate) { return [{ title: 'Demo', url: 'https://example.test/' + candidate.id }]; }
  };

  const ok = await runSource(demo, { type: 'movie', titles: ['Teszt Film'], year: 2022 });
  assert.strictEqual(ok.streams.length, 1);
  assert.strictEqual(ok.streams[0].url, 'https://example.test/a');

  const no = await runSource(demo, { type: 'movie', titles: ['Teszt Film'], year: 2020 });
  assert.strictEqual(no.streams.length, 0);

  const malformedLinks = {
    ...demo,
    async sources() { return [{ title: 'No URL' }, { url: 'javascript:alert(1)' }, { url: 'https://ok.test/video' }]; }
  };
  const filtered = await runSource(malformedLinks, { type: 'movie', titles: ['Teszt Film'], year: 2022 });
  assert.strictEqual(filtered.streams.length, 1);
  assert.strictEqual(filtered.streams[0].url, 'https://ok.test/video');

  const series = {
    id: 'demo-series',
    async search() { return [{ id: 'show', titles: ['Teszt Sorozat'], year: 2020, type: 'series' }]; },
    async episodes() { return [{ id: 'ep1', season: 1, episode: 1 }, { id: 'ep2', season: 1, episode: 2 }]; },
    async sources(detail, episode) { return [{ url: 'https://example.test/' + detail.id + '/' + episode.id }]; }
  };
  const seriesOk = await runSource(series, { type: 'series', titles: ['Teszt Sorozat'], year: 2020, season: 1, episode: 1 });
  assert.strictEqual(seriesOk.streams.length, 1);
  assert.strictEqual(seriesOk.streams[0].url, 'https://example.test/show/ep1');

  const missingEpisodeAdapter = {
    id: 'no-episodes',
    async search() { return [{ id: 'show', titles: ['Teszt Sorozat'], year: 2020, type: 'series' }]; },
    async sources() { return [{ url: 'https://example.test/should-not-play' }]; }
  };
  const seriesNo = await runSource(missingEpisodeAdapter, { type: 'series', titles: ['Teszt Sorozat'], year: 2020, season: 1, episode: 1 });
  assert.strictEqual(seriesNo.streams.length, 0);

  console.log('pipeline tests passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

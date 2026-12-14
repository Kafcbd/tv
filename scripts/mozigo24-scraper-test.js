const assert = require('node:assert/strict');
const { scrapeMozigo24, matches, parseJson } = require('../src/scrapers/mozigo24');
(async () => {
  const meta = { type: 'movie', hungarianTitle: 'Matrix', englishTitle: 'The Matrix', year: '1999' };
  assert.equal(matches({ name: 'Matrix', release_date: '1999-03-31' }, meta), true);
  assert.equal(matches({ name: 'Matrix: Feltámadások', release_date: '2021-12-16' }, meta), false);
  assert.equal(parseJson('\n {"url":"https://ok.ru/videoembed/123"}').url, 'https://ok.ru/videoembed/123');
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url === 'https://mozigo24.hu/') return { ok: true, headers: { getSetCookie: () => ['mz_visitor=x; Path=/'] }, text: async () => 'home' };
    if (url.includes('/api/v3/get-search-data')) return { ok: true, text: async () => JSON.stringify({ status: true, movieList: [{ name: 'Matrix', slug: 'matrix', release_date: '1999-03-31' }] }) };
    if (url.includes('/watch/')) return { ok: true, text: async () => '<div data-video-url="token123"></div>' };
    if (url.includes('/video/stream/')) return { ok: true, text: async () => JSON.stringify({ url: 'https://ok.ru/videoembed/123' }) };
    throw new Error('Unexpected URL ' + url);
  };
  const resolveAnyEmbed = async (url, context) => [{ title: 'Matrix', url: 'https://cdn.example/matrix.m3u8', embed: { provider: 'okru', title: 'Different embed label', url }, testContext: context }];
  const streams = await scrapeMozigo24(meta, { fetch, resolveAnyEmbed });
  assert.equal(calls.length, 4);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].sourcePage.title, 'Matrix');
  assert.equal(streams[0].sourcePage.verified, true);
  assert.equal(streams[0].embed.title, 'Different embed label');
  console.log('MoziGo24 scraper tests passed');
})().catch(error => { console.error(error); process.exit(1); });

const assert = require('node:assert/strict');
const { scrapeFilmi, extractCards, extractEmbed } = require('../src/scrapers/filmi');
(async () => {
  const html = '<div class="card tip"><a href="/video/123">Matrix 1999</a></div></div>';
  assert.equal(extractCards(html)[0].title, 'Matrix 1999');
  assert.equal(require('../src/scrapers/filmi').titleMatches('Mátrix: Feltámadások', { hungarianTitle: 'Matrix', year: '1999' }), false);
  assert.equal(extractEmbed('<iframe src="https://ok.ru/videoembed/123"></iframe>'), 'https://ok.ru/videoembed/123');
  const calls = [];
  const fetch = async (url) => { calls.push(url); return { ok: true, text: async () => url.includes('?search=') ? html : '<h1>Matrix</h1><iframe src="https://ok.ru/videoembed/123"></iframe>' }; };
  const resolveAnyEmbed = async (url, context) => [{ title: 'Matrix', url: 'https://cdn.example/matrix.m3u8', source: 'okru', embed: { provider: 'okru', title: 'Matrix', url } , testContext: context }];
  const streams = await scrapeFilmi({ type: 'movie', hungarianTitle: 'Matrix', englishTitle: 'The Matrix', year: '1999' }, { fetch, resolveAnyEmbed });
  assert.equal(calls.length, 2);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].sourcePage.title, 'Matrix 1999');
  assert.equal(streams[0].embed.title, 'Matrix');
  assert.equal(streams[0].sourcePage.verified, true);
  console.log('Filmi.hu scraper tests passed');
})().catch(error => { console.error(error); process.exit(1); });

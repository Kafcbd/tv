const assert = require('assert');
const { createFilmyHuAdapter, parseCards } = require('../src/adapters/filmy-hu');
function card(title, year, imdb, type) {
  return '<div class="card tip"><div class="card-title"><a href="/video/123">' + title +
    '</a></div><div class="card-meta"><small class="float-right text-white font-weight-normal">' + imdb +
    '</small><small class="float-right font-weight-normal">' + year +
    '</small>' + (type || 'FILM') + '</div></div>';
}
const parsed = parseCards(card('Teszt Film','2022','IMDb tt1234567') + card('Teszt Sorozat','2020','tt7654321','SOROZAT'));
assert.strictEqual(parsed.length,2);
assert.strictEqual(parsed[0].year,2022);
assert.strictEqual(parsed[0].type,'movie');
assert.strictEqual(parsed[0].externalId,'tt1234567');
assert.strictEqual(parsed[1].type,'series');
const pages = new Map();
pages.set('https://filmi.hu/?search=Teszt%20Film',card('Teszt Film','2022','tt1234567'));
pages.set('https://filmi.hu/?search=Test%20Movie',card('Teszt Film','2022','tt1234567'));
pages.set('https://filmi.hu/video/123','<iframe src="//player.example/embed/123"></iframe>');
const fetchMock = async url => ({ok:true,text:async()=>pages.get(String(url))||''});
(async()=>{
 const adapter=createFilmyHuAdapter(fetchMock);
 const results=await adapter.search({titles:['Teszt Film','Test Movie']});
 assert.strictEqual(results.length,1,'same detail page must be deduplicated');
 const streams=await adapter.sources(results[0],null);
 assert.strictEqual(streams[0].url,'https://player.example/embed/123');
 console.log('filmy-hu adapter tests passed');
})().catch(error=>{console.error(error);process.exitCode=1;});

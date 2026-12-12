const assert=require('assert');
const {createFilmpapaAdapter}=require('../src/adapters/filmpapa');
const pages=new Map([
 ['https://filmek.club/page/1/?s=Teszt','<div class="movie-preview-content"><div class="movie-details"><span class="movie-title"><a href="/film/teszt" title="Teszt Film">Teszt Film</a></span><span class="movie-release">2020</span></div></div>'],
 ['https://filmek.club/film/teszt','<iframe src="//player.example/embed"></iframe>']
]);
const fetchMock=async url=>({ok:true,text:async()=>pages.get(String(url))||''});
(async()=>{const a=createFilmpapaAdapter(fetchMock),r=await a.search({titles:['Teszt']});assert.strictEqual(r.length,1);assert.strictEqual(r[0].year,2020);const s=await a.sources(r[0]);assert.strictEqual(s[0].url,'https://player.example/embed');console.log('filmpapa adapter tests passed');})().catch(e=>{console.error(e);process.exitCode=1;});

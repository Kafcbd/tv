const assert=require('assert');
const {createFilmecskeAdapter}=require('../src/adapters/filmecske');
const pages=new Map([
 ['http://www.filmecske.hu/film-kereso/itemlist/filterfork2?&f%5Bg%5D%5Btext%5D=Teszt','<a href="/film/teszt" title="Teszt Film; Nézd online">Teszt</a>'],
 ['http://www.filmecske.hu/film/teszt','<p>Akció, 2021</p><div class="videoWrapper"><iframe src="//player.example/e/1"></iframe></div>']
]);
const fetchMock=async url=>({ok:true,text:async()=>pages.get(String(url))||''});
(async()=>{const a=createFilmecskeAdapter(fetchMock),r=await a.search({titles:['Teszt Film']});assert.strictEqual(r.length,1);assert.strictEqual(r[0].year,2021);assert.strictEqual(r[0].type,'movie');const s=await a.sources(r[0]);assert.strictEqual(s[0].url,'https://player.example/e/1');console.log('filmecske adapter tests passed');})().catch(e=>{console.error(e);process.exitCode=1;});

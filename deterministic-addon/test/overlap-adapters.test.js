const assert=require('assert');
const registry=require('../src/sources');
const specs=[
 ['jobbmintatv','./jobbmintatv'],
 ['sorozat-cc','./sorozat-cc'],
 ['sorozatok-net','./sorozatok-net'],
 ['dmdamedia','./dmdamedia'],
 ['filmvilag2','./filmvilag2']
];
for(const [id,path] of specs){
 const item=registry.find(x=>x.id===id);
 assert(item && item.adapter===('./adapters/'+path.slice(2)),'registry adapter '+id);
 const factory=require(path).createAdapter;
 assert.strictEqual(typeof factory,'function');
 const adapter=factory(async()=>({ok:true,text:async()=>'',json:async()=>({}),headers:{get:()=>null}}));
 assert.strictEqual(typeof adapter.search,'function');
 assert.strictEqual(typeof adapter.sources,'function');
}
const conditional=require('../src/adapters/conditional-overlap');
for(const adapter of [conditional.createFilmezekAdapter(),conditional.createIndavideoAdapter()]){
 assert.deepStrictEqual(await adapter.search({titles:['X']}),[]);
}
console.log('overlap adapter registration tests passed');

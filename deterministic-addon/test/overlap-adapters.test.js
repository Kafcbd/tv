const assert=require('assert');
const registry=require('../src/sources');
const specs=[
 ['jobbmintatv','../src/adapters/jobbmintatv'],
 ['sorozat-cc','../src/adapters/sorozat-cc'],
 ['sorozatok-net','../src/adapters/sorozatok-net'],
 ['dmdamedia','../src/adapters/dmdamedia'],
 ['filmvilag2','../src/adapters/filmvilag2']
];
for(const [id,path] of specs){
 const item=registry.find(x=>x.id===id);
 assert(item && item.adapter===path.replace('../src','.'),'registry adapter '+id);
 const factory=require(path).createAdapter;
 assert.strictEqual(typeof factory,'function');
 const adapter=factory(async()=>({ok:true,text:async()=>'',json:async()=>({}),headers:{get:()=>null}}));
 assert.strictEqual(typeof adapter.search,'function');
 assert.strictEqual(typeof adapter.sources,'function');
}
(async()=>{
 const conditional=require('../src/adapters/conditional-overlap');
 for(const adapter of [conditional.createFilmezekAdapter(),conditional.createIndavideoAdapter()]){
  assert.deepStrictEqual(await adapter.search({titles:['X']}),[]);
 }
 console.log('overlap adapter registration tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});

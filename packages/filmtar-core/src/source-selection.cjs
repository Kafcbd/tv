'use strict';
const DEFINITIONS = [
  ['videa','Videa',['movie','series']],['filminvazio','Filminvázió',['movie','series']],
  ['indavideo','Indavideo',['movie','series']],['jobbmintatv','JobbMintATV',['movie','series']],
  ['hdmozi','HDMozi',['movie','series']],['filmvilag2','Filmvilág2',['movie','series']],
  ['mediaklikk','MédiaKlikk',['movie','series']],['netmozi','NetMozi',['movie','series']],
  ['filmezek','Filmezek',['movie','series']],['onlinefilmek','OnlineFilmek',['movie','series']],
  ['dmdamedia','DMDAMedia',['movie','series']],['mesefilm','MeseFilm',['movie','series']],
  ['videakid','Videakid',['movie','series']],['sorozatoknet','Sorozatok.net',['movie','series']],
  ['onianime','OniAnime',['movie','series']],['sorozatcc','Sorozat.cc',['movie','series']],
  ['filmi','Filmi.hu',['movie']],['mozigo24','MoziGo24',['movie']]
];
const SOURCE_REGISTRY = Object.freeze(DEFINITIONS.map(([id,name,types],index) =>
  Object.freeze({id,name,types:Object.freeze(types),priority:100-index})));
function normalizeMediaType(media) {
  const value=typeof media==='string'?media:media&&(media.type||media.mediaType);
  return value==='series'?'series':'movie';
}
function asSet(value){return new Set(Array.isArray(value)?value.map(String):[]);}
function statFor(stats,id){return !stats?{}:stats instanceof Map?(stats.get(id)||{}):(stats[id]||{});}
function scoreSource(source,options={}) {
  const preferred=Array.isArray(options.preferredSources)?options.preferredSources:[];
  const pi=preferred.indexOf(source.id),stats=statFor(options.sourceStats,source.id);
  const rate=Number.isFinite(Number(stats.successRate))?Math.max(0,Math.min(1,Number(stats.successRate))):null;
  const latency=Number.isFinite(Number(stats.averageLatencyMs))?Math.max(0,Number(stats.averageLatencyMs)):0;
  const failures=Number.isFinite(Number(stats.consecutiveFailures))?Math.max(0,Number(stats.consecutiveFailures)):0;
  return (pi>=0?10000-pi*100:0)+source.priority+(rate===null?0:rate*100)-Math.min(latency,60000)/1000-failures*5;
}
function chooseSources(media,options={}) {
  const type=normalizeMediaType(media);
  const enabled=options.enabledSources?asSet(options.enabledSources):null;
  const disabled=asSet([...(options.disabledSources||[]),...(options.excludeSources||[])]);
  const ranked=SOURCE_REGISTRY.filter(s=>s.types.includes(type))
    .filter(s=>!enabled||enabled.has(s.id)).filter(s=>!disabled.has(s.id))
    .map(source=>({source,score:scoreSource(source,options)}))
    .sort((a,b)=>b.score-a.score||b.source.priority-a.source.priority)
    .map(x=>x.source.id);
  const limit=Number.isInteger(options.limit)&&options.limit>=0?options.limit:ranked.length;
  return ranked.slice(0,limit);
}
function rankFallbackSources(media,options={}) {
  const tried=asSet(options.triedSources||options.attemptedSources);
  return chooseSources(media,options).filter(id=>!tried.has(id));
}
function getSourceRegistry(){return SOURCE_REGISTRY.map(s=>({...s,types:[...s.types]}));}
module.exports={SOURCE_REGISTRY,chooseSources,rankFallbackSources,getSourceRegistry,normalizeMediaType};

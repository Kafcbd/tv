// Nuvio device-side Filminvázió scraper.
// The user's device fetches Filminvázió/Dooplayer pages; Videa MP4 resolving
// is delegated to the addon's existing Videa extractor through the bridge API.
var API_BASE = 'https://tv-git-feature-filminvazio-dooplayer-kafcbd.vercel.app';
var SITE = 'https://filminvazio.cc';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

function decode(s) {
  return String(s || '').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#0*39;/gi,"'")
    .replace(/&#x([0-9a-f]+);/gi,function(_,n){return String.fromCodePoint(parseInt(n,16));})
    .replace(/&#([0-9]+);/g,function(_,n){return String.fromCodePoint(parseInt(n,10));});
}
function abs(raw,base) { try{return new URL(decode(raw),base||SITE).href;}catch(_){return '';} }
async function getText(url,referer) {
  var r=await fetch(url,{headers:{'User-Agent':UA,'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8','Accept-Language':'hu-HU,hu;q=0.9,en;q=0.7','Referer':referer||SITE}});
  if(!r.ok)return '';
  return await r.text();
}
function anchors(html) {
  var out=[],re=/<a\b([^>]*?)href\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a>/gi,m;
  while((m=re.exec(String(html||'')))!==null){var u=abs(m[3]);if(u&&/^https:\/\/filminvazio\.cc\//i.test(u))out.push(u.split('#')[0]);}
  return out;
}
function episodeNo(url) {
  var p='';try{p=new URL(url).pathname;}catch(_){}
  var patterns=[
    /(?:^|[-_/])(\d+)x0*(\d+)(?:[-_/]|$)/i,
    /(?:^|[-_/])s0*(\d+)e0*(\d+)(?:[-_/]|$)/i,
    /(?:^|[-_/])(\d+)[.-]evad[-_/]?(\d+)[.-]resz(?:[-_/]|$)/i
  ];
  for(var i=0;i<patterns.length;i++){var m=p.match(patterns[i]);if(m)return {season:+m[1],episode:+m[2]};}
  return null;
}
function options(html) {
  var out=[],re=/<li\b([^>]*class\s*=\s*["'][^"']*dooplay_player_option[^"']*["'][^>]*)>/gi,m;
  while((m=re.exec(String(html||'')))!==null){
    var a=m[1],read=function(n){var x=a.match(new RegExp(n+"=([^ >]+)","i"));return x?decode(x[1].replace(/^['"]|['"]$/g,'')):'';};
    var post=read('data-post'),nume=read('data-nume'),type=read('data-type');
    if(post&&nume)out.push({post:post,nume:nume,type:type||'movie'});
  }
  return out;
}
function ajaxUrl(html) {
  var s=String(html||''),m=s.match(/(?:url|ajaxurl)\s*:\s*["']([^"']*admin-ajax\.php[^"']*)["']/i)||s.match(/["']ajaxurl["']\s*:\s*["']([^"']*admin-ajax\.php[^"']*)["']/i);
  return abs(m?m[1]:'/wp-admin/admin-ajax.php');
}
async function getEmbed(page,html,opt) {
  var body=new URLSearchParams({action:'doo_player_ajax',post:opt.post,nume:opt.nume,type:opt.type});
  var r=await fetch(ajaxUrl(html),{method:'POST',headers:{'User-Agent':UA,'Accept':'application/json, text/javascript, */*; q=0.01','Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest','Origin':SITE,'Referer':page},body:body.toString()});
  if(!r.ok)return '';
  var p=await r.json().catch(function(){return null;});
  if(p&&typeof p.embed_url==='string')return abs(p.embed_url,page);
  if(p&&typeof p.embed==='string'){var m=p.embed.match(/(?:src|href)=["']([^"']+)["']/i);if(m)return abs(m[1],page);}
  return '';
}
function getVcode(html) {
  var pats=[/\bvcode\s*[:=]\s*["']([A-Za-z0-9]{16})["']/i,/["']vcode["']\s*:\s*["']([A-Za-z0-9]{16})["']/i,/video[_-]?code\s*[:=]\s*["']([A-Za-z0-9]{16})["']/i];
  for(var i=0;i<pats.length;i++){var m=String(html||'').match(pats[i]);if(m)return m[1];}
  return '';
}
function terms(meta) {
  var titles=[],raw=[meta.hungarianTitle,meta.englishTitle];
  for(var i=0;i<raw.length;i++){var t=String(raw[i]||'').trim();if(t&&titles.indexOf(t)<0)titles.push(t);}
  var out=[];
  titles.forEach(function(t){if(meta.type==='series'){out.push(t+' '+meta.season+'x'+meta.episode,t+' '+meta.season+'. évad '+meta.episode+'. rész',t); }else{if(meta.year)out.push(t+' '+meta.year);out.push(t);}});
  return out.filter(function(t,i){return out.indexOf(t)===i;});
}
function slugifyTitle(value) {
  return String(value||'').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'')
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
}
async function findPages(meta) {
  var queries=terms(meta);
  console.info('[Filminvazio] search terms:',queries.join(' | '));
  var results=await Promise.all(queries.map(function(t){return getText(SITE+'/?s='+encodeURIComponent(t)).catch(function(e){console.warn('[Filminvazio] search failed:',String(e));return '';});}));
  console.info('[Filminvazio] search page sizes:',results.map(function(h){return h.length;}).join(','));
  var found=[];
  results.forEach(function(html){anchors(html).forEach(function(url){
    var path='';try{path=new URL(url).pathname.toLowerCase();}catch(_){}
    if(meta.type==='series'){if(path.indexOf('/resz/')<0&&path.indexOf('/sorozat/')<0)return;var ep=episodeNo(url);if(ep&&(ep.season!==+meta.season||ep.episode!==+meta.episode))return;}
    else if(path.indexOf('/resz/')>=0||!(/\/(film|movie)\//.test(path)))return;
    if(found.indexOf(url)<0)found.push(url);
  });});
  if(meta.type==='series'){
    var shows=found.filter(function(u){var p=new URL(u).pathname;return /\/sorozat\//.test(p)||(!episodeNo(u)&&p.indexOf('/resz/')<0);});
    var showPages=await Promise.all(shows.map(function(u){return getText(u).catch(function(){return '';});}));
    showPages.forEach(function(html){anchors(html).forEach(function(u){var ep=episodeNo(u);if(ep&&ep.season===+meta.season&&ep.episode===+meta.episode&&found.indexOf(u)<0)found.push(u);});});
    found=found.filter(function(u){var ep=episodeNo(u);return ep&&ep.season===+meta.season&&ep.episode===+meta.episode;});
  }
  // Filminvázió commonly uses predictable /resz/<title>-<season>x<episode> slugs.
  // Try these direct episode URLs as a fallback when its WordPress search omits the result.
  if(meta.type==='series') {
    var rawTitles=[meta.hungarianTitle,meta.englishTitle].filter(Boolean);
    for(var ti=0;ti<rawTitles.length;ti++) {
      var candidate=SITE+'/resz/'+slugifyTitle(rawTitles[ti])+'-'+meta.season+'x'+meta.episode;
      if(found.indexOf(candidate)>=0)continue;
      try {
        var candidateHtml=await getText(candidate);
        if(candidateHtml && /dooplay_player_option|player-option-/i.test(candidateHtml)) {
          found.push(candidate);
          console.info('[Filminvazio] direct episode URL matched:',candidate);
        }
      } catch(e) { console.warn('[Filminvazio] direct episode check failed:',candidate,String(e)); }
    }
  }
  console.info('[Filminvazio] candidate episode pages:',found.length,found.join(' | '));
  return found.slice(0,8);
}
async function resolveCode(code,fcode) {
  var q=code?'code='+encodeURIComponent(code):'fcode='+encodeURIComponent(fcode);
  var r=await fetch(API_BASE+'/api/nuvio/videa?'+q,{headers:{'Accept':'application/json'}});
  if(!r.ok)return [];
  var p=await r.json().catch(function(){return null;});
  return p&&Array.isArray(p.streams)?p.streams:[];
}
async function getStreams(tmdbId,mediaType,season,episode) {
  try {
    var type=(mediaType==='series'||mediaType==='tv'||mediaType==='show')?'series':'movie';
    var id=String(tmdbId||'').trim().replace(/\.json$/i,'');
    if(/^\d+$/.test(id))id='tmdb:'+id;
    if(!id)return [];
    var metaUrl=API_BASE+'/api/nuvio/filminvazio/meta?id='+encodeURIComponent(id)+'&type='+type+
      (type==='series'?'&season='+encodeURIComponent(season||1)+'&episode='+encodeURIComponent(episode||1):'');
    var mr=await fetch(metaUrl,{headers:{'Accept':'application/json'}});
    if(!mr.ok)return [];
    var mp=await mr.json(),meta=mp&&mp.media;
    if(!meta||!meta.hungarianTitle&&!meta.englishTitle)return [];
    var pages=await findPages(meta),streams=[],seen={};
    console.info('[Filminvazio] metadata:',meta.hungarianTitle,meta.englishTitle,'type='+type,'S'+season+'E'+episode,'pages='+pages.length);
    for(var pi=0;pi<pages.length;pi++){
      var page=pages[pi],html=await getText(page);
      if(!html)continue;
      var opts=options(html);
      console.info('[Filminvazio] page:',page,'player options='+opts.length);
      for(var oi=0;oi<opts.length&&oi<6;oi++){
        var embed=await getEmbed(page,html,opts[oi]).catch(function(){return '';});
        if(!embed||embed.indexOf('videa.hu')<0){console.info('[Filminvazio] skipped non-Videa/empty embed:',embed);continue;}
        console.info('[Filminvazio] Videa embed:',embed);
        var player=await getText(embed,page).catch(function(){return '';});
        var code=getVcode(player),fcode='';
        try{fcode=new URL(embed).searchParams.get('f')||'';}catch(_){}
        console.info('[Filminvazio] Videa identifiers:', 'code='+(code?'yes':'no'),'fcode='+(fcode||'none'));
        var found=await resolveCode(code,fcode);
        console.info('[Filminvazio] resolved streams:',found.length);
        for(var si=0;si<found.length;si++){var stream=found[si];if(stream.url&&!seen[stream.url]){seen[stream.url]=true;streams.push(stream);}}
      }
      if(streams.length)break;
    }
    console.info('[Filminvazio] final stream count:',streams.length);
    return streams;
  } catch(error) {
    console.warn('[Filminvazio local] scraper failed:',String(error&&error.message||error));
    return [];
  }
}
module.exports={getStreams:getStreams};

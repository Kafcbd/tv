'use strict';

const { extractVideaStreams, extractVideaFCodeStreams, isTitleMatch, isValidRuntime, matchesEpisode, checkPageMetadata } = require('./videa');
const { createSourcePageContext } = require('../matching/source-page');
const BASE = 'https://filminvazio.cc';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

function decode(s) {
  return String(s || '').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#0*39;/gi,"'")
    .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
    .replace(/&#([0-9]+);/g,(_,n)=>String.fromCodePoint(parseInt(n,10)));
}
function abs(raw, base=BASE) { try { return new URL(decode(raw),base).href; } catch { return ''; } }
async function getText(url, referer=BASE) {
  const r=await fetch(url,{headers:{'User-Agent':UA,'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8','Accept-Language':'hu-HU,hu;q=0.9,en;q=0.7','Referer':referer},signal:AbortSignal.timeout(4500),redirect:'follow'});
  return r.ok ? r.text() : '';
}
function anchors(html) {
  const out=[],re=/<a\b([^>]*?)href\s*=\s*(["'])(.*?)\2([^>]*)>([\s\S]*?)<\/a>/gi;let m;
  while((m=re.exec(String(html||'')))!==null){const url=abs(m[3]);const title=decode(m[5].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim());if(url&&/^https:\/\/filminvazio\.cc\//i.test(url))out.push({url:url.split('#')[0],title});}
  return out;
}
function episodeNo(url) {
  let p='';try{p=new URL(url).pathname;}catch{}
  const m=p.match(/(?:^|[-_/])(\d+)x0*(\d+)(?:[-_/]|$)/i);
  return m?{season:+m[1],episode:+m[2]}:null;
}
function getPlayerOptions(html) {
  const out=[],re=/<li\b([^>]*class\s*=\s*["'][^"']*dooplay_player_option[^"']*["'][^>]*)>/gi;let m;
  while((m=re.exec(String(html||'')))!==null){
    const a=m[1],read=n=>{const x=a.match(new RegExp(n+"=([^ >]+)","i"));return x?decode(x[1].replace(/^['"]|['"]$/g,'')):'';};
    const post=read('data-post'),nume=read('data-nume'),type=read('data-type');
    if(post&&nume)out.push({post,nume,type:type||'movie'});
  }
  return out;
}
function ajaxUrl(html) {
  const s=String(html||''),m=s.match(/(?:url|ajaxurl)\s*:\s*["']([^"']*admin-ajax\.php[^"']*)["']/i)||s.match(/["']ajaxurl["']\s*:\s*["']([^"']*admin-ajax\.php[^"']*)["']/i);
  return abs(m?m[1]:'/wp-admin/admin-ajax.php');
}
async function requestEmbed(page,html,opt) {
  const body=new URLSearchParams({action:'doo_player_ajax',post:String(opt.post),nume:String(opt.nume),type:String(opt.type)});
  const r=await fetch(ajaxUrl(html),{method:'POST',headers:{'User-Agent':UA,'Accept':'application/json, text/javascript, */*; q=0.01','Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest','Origin':BASE,'Referer':page},body:body.toString(),signal:AbortSignal.timeout(4500),redirect:'follow'});
  if(!r.ok)return '';
  const p=await r.json().catch(()=>null);
  if(typeof p?.embed_url==='string')return abs(p.embed_url,page);
  if(typeof p?.embed==='string'){const m=p.embed.match(/(?:src|href)=["']([^"']+)["']/i);if(m)return abs(m[1],page);}
  return '';
}
function extractVideaCodes(embed,html) {
  const found=[],add=v=>{v=String(v||'').trim();if(/^[A-Za-z0-9]{16}$/.test(v)&&!found.includes(v))found.push(v);};
  const pats=[/\bvcode\s*[:=]\s*["']([A-Za-z0-9]{16})["']/i,/["']vcode["']\s*:\s*["']([A-Za-z0-9]{16})["']/i,/video[_-]?code\s*[:=]\s*["']([A-Za-z0-9]{16})["']/i,/\/videok\/[^"'\s<>]*?-([A-Za-z0-9]{16})(?:["'/?#]|$)/i];
  for(const re of pats){const m=String(html||'').match(re);if(m)add(m[1]);}
  try{const m=new URL(embed).pathname.match(/-([A-Za-z0-9]{16})(?:\/|$)/);if(m)add(m[1]);}catch{}
  return found;
}
async function resolveVidea(embed,page,sourceContext) {
  let html='';try{html=await getText(embed,page);}catch{}
  for(const code of extractVideaCodes(embed,html)){const d=await extractVideaStreams(code,sourceContext).catch(()=>null);if(d?.sources?.length)return d;}
  try{const f=new URL(embed).searchParams.get('f');if(f){const d=await extractVideaFCodeStreams(f).catch(()=>null);if(d?.sources?.length)return {...d,sources:(d.sources||[]).map(stream=>({...stream,sourcePage:{...sourceContext.sourcePage},embed:{provider:'videa',title:stream.videoTitle||d.videoTitle||'',url:embed}}))};}}catch{}
  return null;
}
function extractPageTitle(html) {
  const s=String(html||'');
  const match=s.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||s.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  return match?decode(match[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()).replace(/\s*[|–-]\s*Filminvázió.*$/i,'').trim():'';
}

function searchTerms(meta) {
  const titles=[...new Set([meta.hungarianTitle,meta.englishTitle].filter(Boolean).map(x=>String(x).trim()).filter(Boolean))],out=[];
  for(const t of titles){if(meta.type==='series')out.push(t+' '+meta.season+'x'+meta.episode,t+' '+meta.season+'. évad '+meta.episode+'. rész');else{if(meta.year)out.push(t+' '+meta.year);out.push(t);}}
  return [...new Set(out)];
}
async function findEpisodePages(meta) {
  const pages=new Map(),results=await Promise.all(searchTerms(meta).map(async t=>{try{return await getText(BASE+'/?s='+encodeURIComponent(t));}catch{return '';}}));
  for(const html of results)for(const a of anchors(html)){
    let p='';try{p=new URL(a.url).pathname.toLowerCase();}catch{}
    if(meta.type==='series'){if(!/\/resz\//.test(p)&&!/\/sorozat\//.test(p))continue;const e=episodeNo(a.url);if(e&&(e.season!==+meta.season||e.episode!==+meta.episode))continue;}
    else if(/\/resz\//.test(p)||! /\/(?:film|movie)\//.test(p))continue;
    pages.set(a.url,a);
  }
  if(meta.type==='series')for(const a of [...pages.values()]){
    let p='';try{p=new URL(a.url).pathname.toLowerCase();}catch{}if(!/\/sorozat\//.test(p))continue;
    let h='';try{h=await getText(a.url);}catch{}
    for(const ep of anchors(h)){const e=episodeNo(ep.url);if(e&&e.season===+meta.season&&e.episode===+meta.episode)pages.set(ep.url,ep);}
  }
  let list=[...pages.values()];
  if(meta.type==='series')list=list.filter(a=>{const e=episodeNo(a.url);return e&&e.season===+meta.season&&e.episode===+meta.episode;});
  // Prefer the predictable episode slug before relying on WordPress search results.
  if(meta.type==='series' && !list.length) {
    const titles=[meta.hungarianTitle,meta.englishTitle].filter(Boolean);
    for(const title of titles) {
      const slug=String(title).toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
      const candidate=BASE+'/resz/'+slug+'-'+meta.season+'x'+meta.episode;
      try {
        const html=await getText(candidate);
        if(html && /dooplay_player_option|player-option-/i.test(html)) { list.push({url:candidate,title:''}); break; }
      } catch {}
    }
  }
  return list.slice(0,8);
}
async function scrapeFilminvazio(meta) {
  if(!meta||!['movie','series'].includes(meta.type)||(meta.type==='series'&&(!meta.season||!meta.episode)))return [];
  try{
    const pages=await findEpisodePages(meta);if(!pages.length)return [];
    const streams=[],seen=new Set();
    for(const pageInfo of pages){
      const page=pageInfo.url;
      let html='';try{html=await getText(page);}catch{}if(!html)continue;
      const sourceTitle=pageInfo.title||extractPageTitle(html);
      const pathTitle=(()=>{try{return decode(new URL(page).pathname.replace(/\//g,' '));}catch{return '';}})();
      const sourceTitleEvidence=[sourceTitle,pathTitle].filter(Boolean).join(' ');
      const isSeries=meta.type==='series';
      const titleMatched=isTitleMatch(meta.hungarianTitle,sourceTitleEvidence,meta.year,isSeries)||isTitleMatch(meta.englishTitle,sourceTitleEvidence,meta.year,isSeries);
      const routeEpisode=episodeNo(page);
      const episodeTitleMatched=isSeries&&matchesEpisode(sourceTitleEvidence,meta.season,meta.episode,meta.episodeTitle);
      const seasonMatched=isSeries&&((routeEpisode?.season===Number(meta.season)&&routeEpisode?.episode===Number(meta.episode))||episodeTitleMatched);
      const episodeMatched=seasonMatched;
      const pageCheck=!isSeries?checkPageMetadata(html,meta):null;
      const sourceContext=createSourcePageContext({sourceId:'filminvazio',url:page,title:sourceTitle,meta,pageLoaded:true,titleMatched,season:meta.season,episode:meta.episode,seasonMatched,episodeMatched,yearMatched:Boolean(pageCheck?.match)});
      for(const opt of getPlayerOptions(html).slice(0,6)){
        let embed='';try{embed=await requestEmbed(page,html,opt);}catch{}if(!embed||!/videa\.hu/i.test(embed))continue;
        const video=await resolveVidea(embed,page,sourceContext);if(!video?.sources?.length)continue;
        if(video.duration&&!isValidRuntime(video.duration,meta))continue;
        for(const v of video.sources){
          if(!v.url||seen.has(v.url))continue;seen.add(v.url);
          const q=v.height>=1080?'1080p':v.height>=720?'720p':String(v.height)+'p',mins=v.duration?Math.round(v.duration/60):0;
          streams.push({name:'[HU] Filminvázió → Videa '+q,title:(sourceContext.sourcePage.title||meta.hungarianTitle||meta.englishTitle)+'\n🇭🇺 Filminvázió • Videa • '+q+(mins?' • '+mins+' perc':''),url:v.url,sourcePage:{...sourceContext.sourcePage},embed:v.embed||{provider:'videa',title:video.videoTitle||'',url:embed},quality:v.height>=1080?'1080p':v.height>=720?'720p':v.height>=480?'480p':'360p',height:v.height,source:'videa',yearVerified:true,behaviorHints:{bingeGroup:'hu-filminvazio-videa-'+q}});
        }
      }
      if(streams.length)break;
    }
    return streams;
  }catch(e){console.warn('[Filminvázió] scraper failed:',e?.message||e);return [];}
}
module.exports={scrapeFilminvazio,findEpisodePages,getPlayerOptions,extractVideaCodes,extractPageTitle};

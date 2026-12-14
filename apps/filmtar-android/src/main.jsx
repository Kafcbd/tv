import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {rankFallbackSources} from '@filmtar/core';
import {Capacitor} from '@capacitor/core';
import {VideoPlayer} from '@capgo/capacitor-video-player';
import {ExternalPlayer} from '@filmtar/native-player';
import './style.css';
const API=(import.meta.env.VITE_FILMTAR_API_URL||'https://tv-kafcbd.vercel.app').replace(/\/+$/,'');
const LIVE=['hu-live-orszagos','hu-live-film','hu-live-doksi','hu-live-sport','hu-live-gyerek','hu-live-helyi'];
const FALLBACK='https://images.metahub.space/poster/medium/tt0133093/img';
const clean=s=>String(s||'').replace(/<[^>]*>/g,'').trim();
const img=x=>x?.poster||x?.background||FALLBACK;
const yr=x=>String(x?.releaseInfo||x?.year||'').slice(0,4);
const warn=s=>!!(s.warning||s.warnings?.length||s.matchDetails?.warning||s.matchDetails?.warnings?.length||s.matchDetails?.warningText);
const q=s=>s.quality||((String(s.name||'')+' '+String(s.title||'')).match(/1080p|720p|480p|360p/i)||[])[0]||'HD';
const get=async p=>{const r=await fetch(API+p,{headers:{Accept:'application/json'}});if(!r.ok)throw Error('HTTP '+r.status);return r.json();};
const NATIVE_PLAYER_ID='filmtar-native-player';
const streamHeaders=stream=>{
 const supplied={...(stream?.headers||{}),...(stream?.requestHeaders||{}),...(stream?.behaviorHints?.proxyHeaders?.request||{})};
 const headers={};
 for(const [key,value] of Object.entries(supplied)) if(value!=null&&String(value).trim()) headers[key]=String(value);
 if(!Object.keys(headers).some(key=>key.toLowerCase()==='user-agent')) headers['User-Agent']=navigator.userAgent||'Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
 return headers;
};
function Poster({item,click}){return <button className="poster" onClick={()=>click(item)}><img loading="lazy" src={img(item)} onError={e=>e.currentTarget.src=FALLBACK}/><b>{clean(item.name)}</b><small>{yr(item)}</small></button>;}
function Shelf({title,items,click}){return items?.length?<section className="shelf"><h2>{title}</h2><div className="rail">{items.map(x=><Poster key={x.id} item={x} click={click}/>)}</div></section>:null;}
function App(){
 const [tab,T]=useState('home'),[online,O]=useState(false),[movies,M]=useState([]),[series,S]=useState([]),[hu,H]=useState([]),[live,L]=useState([]);
 const [query,Q]=useState(''),[filter,F]=useState('all'),[hits,X]=useState([]),[item,I]=useState(null),[meta,Meta]=useState(null),[streams,Streams]=useState([]),[episodes,E]=useState([]),[season,Season]=useState(1),[episode,Episode]=useState(null),[busy,B]=useState(false),[error,Err]=useState('');
 const [player,P]=useState(null),[playerIndex,PI]=useState(0),[playerError,PE]=useState('');const video=useRef(null),hls=useRef(null),started=useRef(false),timer=useRef(null);
 const cleanStreams=useMemo(()=>streams.filter(s=>s.url||s.externalUrl),[streams]);
 const best=useMemo(()=>cleanStreams.find(s=>!warn(s))||cleanStreams[0]||null,[cleanStreams]);
 const liveFiltered=useMemo(()=>live.filter(x=>!query||clean(x.name).toLowerCase().includes(query.toLowerCase())),[live,query]);
 const fallbackOrder=useMemo(()=>{const ids=rankFallbackSources(item?.type||'movie');return [...cleanStreams].sort((a,b)=>Number(warn(a))-Number(warn(b))||(Number(b.matchScore)||0)-(Number(a.matchScore)||0)||((ids.indexOf(a.source)<0?999:ids.indexOf(a.source))-(ids.indexOf(b.source)<0?999:ids.indexOf(b.source))));},[cleanStreams,item]);
 useEffect(()=>{let on=true;Promise.all([get('/api/health'),get('/catalog/movie/hu-popular-movies.json'),get('/catalog/series/hu-popular-series.json'),get('/catalog/movie/hu-hungarian-movies.json'),...LIVE.map(id=>get('/catalog/tv/'+id+'.json').catch(()=>({metas:[]})))]).then(([health,m,s,h,...tv])=>{if(!on)return;O(health.status==='ok');M(m.metas||[]);S(s.metas||[]);H(h.metas||[]);L(tv.flatMap(x=>x.metas||[]));}).catch(()=>O(false));return()=>{on=false;};},[]);
 useEffect(()=>{if(!query.trim()){X([]);return;}let dead=false;const t=setTimeout(async()=>{B(true);const types=filter==='all'?['movie','series']:filter==='tv'?[]:[filter];try{const [m,s]=await Promise.all([types.includes('movie')?get('/catalog/movie/hu-popular-movies.json?search='+encodeURIComponent(query)).catch(()=>({metas:[]})):Promise.resolve({metas:[]}),types.includes('series')?get('/catalog/series/hu-popular-series.json?search='+encodeURIComponent(query)).catch(()=>({metas:[]})):Promise.resolve({metas:[]})]);if(!dead)X([...(m.metas||[]),...(s.metas||[]),...(filter==='tv'||filter==='all'?live.filter(x=>clean(x.name).toLowerCase().includes(query.toLowerCase())):[])]);}finally{if(!dead)B(false);}},250);return()=>{dead=true;clearTimeout(t);};},[query,filter,live]);
 async function openItem(x){I(x);Meta(x);Streams([]);E([]);Episode(null);Err('');T('detail');B(true);try{const r=await get('/meta/'+(x.type||'movie')+'/'+encodeURIComponent(x.id)+'.json');const m=r.meta||x;Meta(m);E(m.videos||[]);Season(Math.min(...(m.videos||[]).map(v=>Number(v.season)||1),1));}catch(e){Err('Az adatlap betöltése nem sikerült.');}finally{B(false);}}
 async function loadStreams(x,ep){B(true);Err('');try{const id=ep?.id||x.id;const type=x.type==='series'?'series':x.type==='tv'?'tv':'movie';const r=await get('/stream/'+type+'/'+encodeURIComponent(id)+'.json?timeout=30');const list=(r.streams||[]).map((s,i)=>({...s,_index:i})).sort((a,b)=>(Number(b.matchScore)||0)-(Number(a.matchScore)||0));Streams(list);if(!list.length)Err('Ehhez a címhez jelenleg nincs elérhető forrás.');return list;}catch(e){Err('A forráslekérés sikertelen: '+e.message);return [];}finally{B(false);}}
 function play(s){if(!s)return;P(s);PI(Math.max(0,fallbackOrder.findIndex(x=>x.url===s.url)));PE('');started.current=false;T('player');}
 async function next(){if(Capacitor.isNativePlatform())await VideoPlayer.exitPlayer().catch(()=>{});const n=playerIndex+1;if(n<fallbackOrder.length){PI(n);P(fallbackOrder[n]);PE('A forrás nem indult el, következő forrás…');started.current=false;}else PE('Nem sikerült elindítani a további forrásokat.');}
 useEffect(()=>{
  if(tab!=='player'||!player?.url)return;
  let dead=false;
  const headers=streamHeaders(player);
  if(Capacitor.isNativePlatform()){
   (async()=>{
    try{
     const result=await VideoPlayer.initPlayer({playerId:NATIVE_PLAYER_ID,mode:'fullscreen',url:player.url,title:clean(meta?.name||item?.name||'FilmTár'),smallTitle:player.sourceName||player.source||'FilmTár forrás',headers,showControls:true,pipEnabled:true,bkmodeEnabled:false,chromecast:false,accentColor:'#E50914'});
     if(dead)return;
     if(!result?.result)throw new Error(result?.message||'A natív lejátszó nem indult el.');
     const deadline=Date.now()+5000;
     while(!dead&&Date.now()<deadline){
      const state=await VideoPlayer.isPlaying({playerId:NATIVE_PLAYER_ID}).catch(()=>null);
      if(state?.result&&state?.value===true){started.current=true;PE('');return;}
      await new Promise(resolve=>setTimeout(resolve,350));
     }
     if(!dead&&!started.current)await next();
    }catch(e){if(!dead){PE('Natív lejátszóhiba: '+e.message);next();}}
   })();
   return()=>{dead=true;};
  }
  const v=video.current;if(!v)return;
  const playing=()=>{started.current=true;PE('');};
  const failed=()=>{if(!dead&&!started.current)next();};
  v.addEventListener('playing',playing);v.addEventListener('error',failed);
  timer.current=setTimeout(()=>{if(!dead&&!started.current)next();},5000);
  (async()=>{try{
   if(/\.m3u8(?:$|[?#])/i.test(player.url)){
    const mod=await import('https://cdn.jsdelivr.net/npm/hls.js@1.6.13/+esm');
    if(mod.default.isSupported()){
     hls.current=new mod.default({xhrSetup:(xhr)=>{for(const [key,value] of Object.entries(headers))xhr.setRequestHeader(key,value);}});
     hls.current.loadSource(player.url);hls.current.attachMedia(v);
     hls.current.on(mod.default.Events.ERROR,(_,d)=>{if(d.fatal&&!dead)next();});
    }else if(!Object.keys(headers).some(key=>key.toLowerCase()==='referer'))v.src=player.url;
    else throw new Error('A böngészős lejátszó nem tudja biztosítani a szükséges HTTP-fejléceket.');
   }else if(Object.keys(headers).some(key=>key.toLowerCase()==='referer'))throw new Error('A stream fejlécet igényel; natív Android-lejátszó szükséges.');
   else v.src=player.url;
   v.play().catch(()=>{});
  }catch(e){if(!dead){PE('Lejátszóhiba: '+e.message);next();}}})();
  return()=>{dead=true;clearTimeout(timer.current);v.removeEventListener('playing',playing);v.removeEventListener('error',failed);hls.current?.destroy();hls.current=null;v.pause();v.removeAttribute('src');v.load();};
 },[tab,player,playerIndex]);
 async function external(){
  if(!player?.url)return;
  const headers=streamHeaders(player);
  try{
   if(Capacitor.getPlatform()==='android') await ExternalPlayer.open({url:player.url,title:clean(meta?.name||item?.name||'FilmTár'),headers});
   else window.open(player.url,'_blank','noopener,noreferrer');
  }catch(e){PE('Külső lejátszó indítása sikertelen: '+(e?.message||e));}
 }
 const openLive=async ch=>{I(ch);Meta(ch);await loadStreams(ch);T('detail');};
 return <div className="app"><header><button className="logo" onClick={()=>T('home')}>FilmTár</button><i className={online?'online':''}/></header>
 {tab==='home'&&<main><section className="hero" style={{backgroundImage:'linear-gradient(0deg,#0b0b0f 0%,transparent 75%),url('+img(movies[0]||series[0])+')'}}><div><small>KIEMELT TARTALOM</small><h1>{clean(movies[0]?.name||'FilmTár')}</h1><p>{clean(movies[0]?.description||'Filmek és sorozatok magyarul.')}</p><button className="red" onClick={()=>movies[0]&&openItem(movies[0])}>▶ Lejátszás</button><button className="light" onClick={()=>movies[0]&&openItem(movies[0])}>Adatlap</button></div></section><Shelf title="Felkapott filmek" items={movies} click={openItem}/><Shelf title="Népszerű sorozatok" items={series} click={openItem}/><Shelf title="Ajánlott magyar tartalmak" items={hu} click={openItem}/></main>}
 {tab==='search'&&<main className="page"><h1>Keresés</h1><input className="search" value={query} onChange={e=>Q(e.target.value)} placeholder="Film, sorozat vagy TV-csatorna…"/><div className="filters">{[['all','Összes'],['movie','Filmek'],['series','Sorozatok'],['tv','TV']].map(([v,n])=><button className={filter===v?'active':''} onClick={()=>F(v)} key={v}>{n}</button>)}</div>{busy&&<p>Keresés…</p>}<div className="grid">{hits.map((x,i)=><Poster key={x.id||i} item={x} click={x.type==='tv'?openLive:openItem}/>)}</div></main>}
 {tab==='live'&&<main className="page"><h1>Élő TV</h1><input className="search" value={query} onChange={e=>Q(e.target.value)} placeholder="Csatorna keresése…"/><div className="channels">{liveFiltered.map(ch=><button key={ch.id} onClick={()=>openLive(ch)}><img src={ch.logo||ch.poster||FALLBACK}/><b>{clean(ch.name)}</b><small>● ÉLŐ</small></button>)}</div></main>}
 {tab==='detail'&&<main className="page detail"><button className="back" onClick={()=>T('home')}>‹ Vissza</button><img className="backdrop" src={img(meta||item)}/><h1>{clean(meta?.name||item?.name)}</h1><p>{yr(meta||item)} {meta?.imdbRating?' · ★ '+meta.imdbRating:''}</p><p>{clean(meta?.description)}</p>{meta?.type==='series'&&episodes.length>0&&<><h2>Évad és epizód</h2><select value={season} onChange={e=>Season(Number(e.target.value))}>{[...new Set(episodes.map(v=>Number(v.season)||1))].sort((a,b)=>a-b).map(n=><option value={n} key={n}>{n}. évad</option>)}</select>{episodes.filter(v=>(Number(v.season)||1)===season).map((ep,i)=><button className="episode" key={ep.id||i} onClick={()=>{Episode(ep);loadStreams(item,ep);}}>{ep.episode||i+1}. {clean(ep.title||ep.name||'Epizód')}</button>)}</> }<button className="red full" onClick={async()=>{const list=await loadStreams(item,episode);const clean=list.filter(s=>!warn(s));play(clean[0]||list[0]);}}>▶ Lejátszás (Legjobb forrás)</button>{streams.length>0&&<section><h2>Elérhető források</h2>{streams.map((s,i)=><button className="source" key={s.url||i} onClick={()=>play(s)}><span><b>{s.sourceName||s.source||s.name||'Forrás'}</b><small>{q(s)} · {s.audio||'Magyar hang'} {s.subtitles?'· Felirat':''}</small>{warn(s)&&<small className="warning">⚠️ {clean(s.warning||s.matchDetails?.warningText||'Ellenőrizendő forrás')}</small>}</span>▶</button>)}</section>}{busy&&<p>Betöltés…</p>}{error&&<p className="warning">{error}</p>}</main>}
 {tab==='player'&&<div className="player"><div className="playerbar"><button onClick={()=>T(item?.type==='tv'?'live':'detail')}>✕ Bezárás</button>{clean(meta?.name||item?.name)}</div><video ref={video} controls autoPlay playsInline/><p className="warning">{playerError}</p><button onClick={next}>Forrás váltása</button><button onClick={external}>Megnyitás külső lejátszóban (VLC / MX)</button></div>}
 <nav><button className={tab==='home'?'sel':''} onClick={()=>T('home')}>⌂<small>Főoldal</small></button><button className={tab==='search'?'sel':''} onClick={()=>{T('search');Q('');}}>⌕<small>Keresés</small></button><button className={tab==='live'?'sel':''} onClick={()=>{T('live');Q('');}}>▣<small>Élő TV</small></button></nav></div>;
}
createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);

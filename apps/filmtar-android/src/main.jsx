import React,{useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {chooseSources} from '@filmtar/core';
import './style.css';
const API_BASE=(import.meta.env.VITE_FILMTAR_API_URL||'https://tv-kafcbd.vercel.app').replace(/\/+$/,'');
function App(){
 const [health,setHealth]=useState({state:'checking',version:'',checkedAt:null});
 const [query,setQuery]=useState('');
 const [mediaType,setMediaType]=useState('movie');
 const sourceCount=useMemo(()=>chooseSources(mediaType).length,[mediaType]);
 useEffect(()=>{
  let active=true;
  const check=async()=>{
   try{
    const response=await fetch(API_BASE+'/api/health',{cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error('HTTP '+response.status);
    const data=await response.json();
    if(active)setHealth({state:data.status==='ok'?'online':'error',version:data.version||'',checkedAt:new Date()});
   }catch{if(active)setHealth({state:'offline',version:'',checkedAt:new Date()});}
  };
  check();const timer=window.setInterval(check,30000);
  return()=>{active=false;window.clearInterval(timer);};
 },[]);
 const statusLabel=health.state==='online'?'Szerver online':health.state==='checking'?'Kapcsolódás…':'Szerver nem elérhető';
 return <main className="app-shell">
  <header className="topbar"><div className="brand-mark">F</div><div className="brand-copy"><span className="eyebrow">MAGYAR STREAMING</span><strong>FilmTár</strong></div><div className={'connection '+health.state}><span className="pulse"/>{statusLabel}</div></header>
  <section className="hero">
   <div className="hero-kicker"><span/> A TE MAGYAR FILMTÁRAD</div>
   <h1>A következő<br/><em>kedvenced</em> itt vár.</h1>
   <p>Filmek és sorozatok magyarul, egyetlen helyen.</p>
   <div className="search-panel">
    <div className="type-switch" role="group" aria-label="Tartalom típusa">
     <button className={mediaType==='movie'?'selected':''} onClick={()=>setMediaType('movie')}>Filmek</button>
     <button className={mediaType==='series'?'selected':''} onClick={()=>setMediaType('series')}>Sorozatok</button>
    </div>
    <div className="search-row"><span className="search-icon">⌕</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Mit szeretnél megnézni?" aria-label="Keresés"/><button className="search-button" onClick={()=>window.dispatchEvent(new CustomEvent('filmtar-search',{detail:{query,mediaType}}))}>Keresés</button></div>
   </div>
  </section>
  <section className="status-grid" aria-label="Szerver állapota">
   <article className="status-card"><span className="card-label">KAPCSOLAT</span><strong className={health.state==='online'?'online-text':''}>{health.state==='online'?'Aktív':health.state==='checking'?'Ellenőrzés':'Kapcsolat nélkül'}</strong><small>{API_BASE.replace(/^https:\/\//,'')}</small></article>
   <article className="status-card"><span className="card-label">ELÉRHETŐ FORRÁSOK</span><strong>{sourceCount}<small className="unit"> / 18</small></strong><small>{mediaType==='movie'?'filmforrás':'sorozatforrás'} a közös forrásválasztóban</small></article>
   <article className="status-card"><span className="card-label">BACKEND VERZIÓ</span><strong>{health.version||'—'}</strong><small>{health.checkedAt?'Utoljára ellenőrizve: '+health.checkedAt.toLocaleTimeString('hu-HU',{hour:'2-digit',minute:'2-digit'}):'Automatikus ellenőrzés'}</small></article>
  </section>
  <footer><span>FILMTÁR HU</span><span>Az első Android kiadás alapverziója</span></footer>
 </main>;
}
createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);

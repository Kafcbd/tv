const BASE = 'https://filmi.hu';
const HEADERS = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8', referer: BASE + '/', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36' };
function decodeHtml(v) { return String(v || '').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))); }
function textOf(v) { return decodeHtml(String(v || '').replace(/<script\b[\s\S]*?<\/script>/gi,'').replace(/<style\b[\s\S]*?<\/style>/gi,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()); }
function attr(tag,name) { const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g; let m; while ((m=re.exec(String(tag||'')))) if (m[1].toLowerCase()===name.toLowerCase()) return decodeHtml(m[2]||m[3]||m[4]||''); return ''; }
function blocks(html,tagName,predicate) {
 const source=String(html||''), openRe=new RegExp('<'+tagName+'\\b[^>]*>','ig'), out=[]; let m;
 while((m=openRe.exec(source))) { if(!predicate(m[0])) continue; const tokenRe=new RegExp('<'+tagName+'\\b[^>]*>|</'+tagName+'\\s*>','ig'); tokenRe.lastIndex=m.index; let depth=0,t;
  while((t=tokenRe.exec(source))) { if(/^<\//.test(t[0])) depth--; else depth++; if(depth===0){out.push(source.slice(m.index,tokenRe.lastIndex));openRe.lastIndex=tokenRe.lastIndex;break;} }
 }
 return out;
}
function yearOf(v){const m=String(v||'').match(/\b(18\d{2}|19\d{2}|20\d{2}|2100)\b/);return m?Number(m[1]):null;}
function parseCards(html) {
 const source=String(html||''), out=[];
 const cards=source.matchAll(/<div\b[^>]*class=["'][^"']*\bcard\b[^"']*\btip\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi);
 for(const match of cards){
  const block=match[1];
  const titleMatch=block.match(/<div\b[^>]*class=["'][^"']*\bcard-title\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i);
  const anchor=block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/i);
  const imdbTag=block.match(/<small\b[^>]*class=["'][^"']*\btext-white\b[^"']*["'][^>]*>([\s\S]*?)<\/small>/i);
  const yearTag=block.match(/<small\b[^>]*>([\s\S]*?)<\/small>/gi);
  const title=titleMatch?textOf(titleMatch[1]):'';
  const yearText=yearTag&&yearTag.map(textOf).find(value=>yearOf(value));
  const releaseYear=yearOf(yearText||'');
  const imdb=imdbTag&&textOf(imdbTag[1]).match(/\btt\d{5,12}\b/i);
  if(!title||!anchor||!releaseYear)continue;
  const href=attr(anchor[0],'href'),detailId=new URL(href,BASE).toString();
  out.push({id:href,detailId,titles:[title],year:releaseYear,type:/SOROZAT/i.test(block)?'series':'movie',...(imdb?{externalId:imdb[0]}:{}),source:'filmy-hu'});
 }
 return out;
}
async function requestText(url,fetchImpl){const r=await fetchImpl(url,{headers:HEADERS,redirect:'follow'});if(!r.ok)throw new Error('Filmy HU HTTP '+r.status);return r.text();}
function createFilmyHuAdapter(fetchImpl=globalThis.fetch){
 if(typeof fetchImpl!=='function')throw new TypeError('Fetch is unavailable');
 return {id:'filmy-hu',
  async search(request){const qs=[...new Set((request.titles||[]).filter(t=>typeof t==='string'&&t.trim()))];const pages=await Promise.all(qs.map(q=>requestText(BASE+'/?search='+encodeURIComponent(q),fetchImpl)));const map=new Map();for(const html of pages)for(const c of parseCards(html))map.set(c.detailId,c);return [...map.values()];},
  async episodes(show,request){const html=await requestText(show.detailId,fetchImpl),out=[];const seasonLinks=[...html.matchAll(/<a\b[^>]*href=["']([^"']*\/video\/\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m=>({href:m[1],title:attr(m[0],'title')||textOf(m[2])})).filter(x=>/\d+\s*\.?\s*évad/i.test(x.title));for(const seasonLink of seasonLinks){const sm=seasonLink.title.match(/(\d+)\s*\.?\s*évad/i);if(!sm||Number(sm[1])!==request.season)continue;const seasonHtml=await requestText(new URL(seasonLink.href,BASE).toString(),fetchImpl);for(const m of seasonHtml.matchAll(/<a\b[^>]*href=["']([^"']*\/video\/\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)){const title=attr(m[0],'title')||textOf(m[2]);const hu=title.match(/(\d+)\s*\.?\s*rész/i),en=title.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i),episode=hu?Number(hu[1]):en?Number(en[2]):null;if(episode!==request.episode)continue;const href=m[1];out.push({id:new URL(href,BASE).toString(),detailId:new URL(href,BASE).toString(),titles:[title],year:show.year,type:'series',season:Number(sm[1]),episode});}}return out;},
  async sources(detail,episode){const url=detail.type==='movie'?detail.detailId:episode&&episode.detailId;if(!url)return[];const html=await requestText(url,fetchImpl),m=html.match(/<iframe\b[^>]*>/i);if(!m)return[];const src=attr(m[0],'src')||attr(m[0],'data-src');if(!src)return[];const resolved=new URL(src,url).toString();return /^https?:\/\//i.test(resolved)?[{url:resolved,title:'Filmy HU – beágyazott lejátszó'}]:[];}
 };
}
module.exports={createAdapter:createFilmyHuAdapter,createFilmyHuAdapter,parseCards,yearOf,textOf};

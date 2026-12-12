const BASE = 'https://filmi.hu';
const HEADERS = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8', referer: BASE + '/', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36' };
function decodeHtml(v) { return String(v || '').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))); }
function textOf(v) { return decodeHtml(String(v || '').replace(/<script\b[\s\S]*?<\/script>/gi,'').replace(/<style\b[\s\S]*?<\/style>/gi,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()); }
function attr(tag,name) { const re = new RegExp('\\b'+name+'\\s*=\\s*(?:"([^"]*)"|\\'([^\\']*)\\'|([^\\s>]+))','i'); const m=String(tag||'').match(re); return m ? decodeHtml(m[1]||m[2]||m[3]||'') : ''; }
function blocks(html,tagName,predicate) {
 const source=String(html||''), openRe=new RegExp('<'+tagName+'\\b[^>]*>','ig'), out=[]; let m;
 while((m=openRe.exec(source))) { if(!predicate(m[0])) continue; const tokenRe=new RegExp('<'+tagName+'\\b[^>]*>|</'+tagName+'\\s*>','ig'); tokenRe.lastIndex=m.index; let depth=0,t;
  while((t=tokenRe.exec(source))) { if(/^<\//.test(t[0])) depth--; else depth++; if(depth===0){out.push(source.slice(m.index,tokenRe.lastIndex));openRe.lastIndex=tokenRe.lastIndex;break;} }
 }
 return out;
}
function yearOf(v){const m=String(v||'').match(/\b(18\d{2}|19\d{2}|20\d{2}|2100)\b/);return m?Number(m[1]):null;}
function parseCards(html) {
 return blocks(html,'div',tag=>{const c=attr(tag,'class').split(/\s+/);return c.includes('card')&&c.includes('tip');}).map(block=>{
  const tm=block.match(/<div\b[^>]*class=["'][^"']*\bcard-title\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i);
  const am=block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/i);
  const im=block.match(/<small\b[^>]*class=["'][^"']*float-right[^"']*text-white[^"']*["'][^>]*>([\s\S]*?)<\/small>/i);
  const ym=block.match(/<small\b[^>]*class=["'][^"']*float-right[^"']*font-weight-normal[^"']*["'][^>]*>([\s\S]*?)<\/small>/i);
  const title=tm?textOf(tm[1]):'', year=yearOf(ym?textOf(ym[1]):'');
  const imdb=im&&textOf(im[1]).match(/\btt\d{5,12}\b/i);
  if(!title||!am||!year)return null;
  const href=attr(am[0],'href'), detailId=new URL(href,BASE).toString();
  return {id:href,detailId,titles:[title],year,type:/SOROZAT/i.test(block)?'series':'movie',...(imdb?{externalId:imdb[0]}:{}),source:'filmy-hu'};
 }).filter(Boolean);
}
async function requestText(url,fetchImpl){const r=await fetchImpl(url,{headers:HEADERS,redirect:'follow'});if(!r.ok)throw new Error('Filmy HU HTTP '+r.status);return r.text();}
function createFilmyHuAdapter(fetchImpl=globalThis.fetch){
 if(typeof fetchImpl!=='function')throw new TypeError('Fetch is unavailable');
 return {id:'filmy-hu',
  async search(request){const qs=[...new Set((request.titles||[]).filter(t=>typeof t==='string'&&t.trim()))];const pages=await Promise.all(qs.map(q=>requestText(BASE+'/?search='+encodeURIComponent(q),fetchImpl)));const map=new Map();for(const html of pages)for(const c of parseCards(html))map.set(c.detailId,c);return [...map.values()];},
  async episodes(show,request){const html=await requestText(show.detailId,fetchImpl),out=[];for(const m of html.matchAll(/<a\b[^>]*href=["']([^"']*\/video\/\d+[^"']*)["'][^>]*>/gi)){const title=attr(m[0],'title')||textOf(m[0]);const se=title.match(/(\d+)\s*\.?\s*évad[\s\S]*?(\d+)\s*\.?\s*rész/i)||title.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i);if(!se)continue;const href=attr(m[0],'href');out.push({id:new URL(href,BASE).toString(),detailId:new URL(href,BASE).toString(),titles:[title],year:show.year,type:'series',season:Number(se[1]),episode:Number(se[2])});}return out.filter(e=>e.season===request.season&&e.episode===request.episode);},
  async sources(detail,episode){const url=detail.type==='movie'?detail.detailId:episode&&episode.detailId;if(!url)return[];const html=await requestText(url,fetchImpl),m=html.match(/<iframe\b[^>]*>/i);if(!m)return[];const src=attr(m[0],'src')||attr(m[0],'data-src');if(!src)return[];const resolved=new URL(src,url).toString();return /^https?:\/\//i.test(resolved)?[{url:resolved,title:'Filmy HU – beágyazott lejátszó'}]:[];}
 };
}
module.exports={createAdapter:createFilmyHuAdapter,createFilmyHuAdapter,parseCards,yearOf,textOf};

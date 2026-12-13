const BASE='http://www.filmecske.hu/';
const HEADERS={accept:'text/html,application/xhtml+xml,*/*;q=0.8',referer:BASE,'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36'};
function decode(s){return String(s||'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');}
function strip(s){return decode(String(s||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());}
function attr(t,n){for(const m of String(t||'').matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))if(m[1].toLowerCase()===n.toLowerCase())return decode(m[2]||m[3]||'');return '';}
function year(s){const m=String(s||'').match(/\b(19\d{2}|20\d{2}|2100)\b/);return m?+m[1]:null;}
async function get(url,fetchImpl){const r=await fetchImpl(new URL(url,BASE).toString(),{headers:HEADERS,redirect:'follow'});if(!r.ok)throw new Error('Filmecske HTTP '+r.status);return r.text();}
function createFilmecskeAdapter(fetchImpl=globalThis.fetch){if(typeof fetchImpl!=='function')throw new TypeError('Fetch unavailable');return{id:'filmecske',
 async search(req){const q=[...new Set((req.titles||[]).filter(t=>typeof t==='string'&&t.trim()))],pages=await Promise.all(q.map(t=>get('film-kereso/itemlist/filterfork2?&f[g][text]='+encodeURIComponent(t),fetchImpl))),map=new Map();for(const html of pages){for(const m of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*title=["']([^"']+)["'][^>]*>/gi)){const href=m[1],raw=strip(m[2]),title=raw.split(';')[0].trim();if(!href||!title)continue;const detailId=new URL(href,BASE).toString(),detail=await get(detailId,fetchImpl),ym=detail.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i),yr=year(ym?strip(ym[1]):'');if(!yr)continue;map.set(detailId,{id:detailId,detailId,titles:[title],year:yr,type:'movie',source:'filmecske'});}}return [...map.values()];},
 async episodes(){return[];},
 async sources(detail){const html=await get(detail.detailId,fetchImpl),wrap=html.match(/<div\b[^>]*class=["'][^"']*videoWrapper[^"']*["'][^>]*>([\s\S]*?)<\/div>/i),body=wrap?wrap[1]:html,out=[];for(const m of body.matchAll(/<iframe\b[^>]*>/gi)){const src=attr(m[0],'src');if(src){const url=new URL(src,detail.detailId).toString();if(/^https?:\/\//i.test(url))out.push({url,title:'Filmecske beágyazott lejátszó'});}}return out;}
};}
module.exports={createAdapter:createFilmecskeAdapter,createFilmecskeAdapter,year,strip};

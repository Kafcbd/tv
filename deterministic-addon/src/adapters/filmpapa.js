const BASE='https://filmek.club';
const HEADERS={accept:'text/html,application/xhtml+xml,*/*;q=0.8',referer:BASE+'/', 'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36'};
function decode(s){return String(s||'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');}
function strip(s){return decode(String(s||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());}
function attr(t,n){for(const m of String(t||'').matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))if(m[1].toLowerCase()===n.toLowerCase())return decode(m[2]||m[3]||'');return '';}
function year(s){const m=String(s||'').match(/\b(18\d{2}|19\d{2}|20\d{2}|2100)\b/);return m?+m[1]:null;}
async function get(url,fetchImpl){const r=await fetchImpl(new URL(url,BASE).toString(),{headers:HEADERS,redirect:'follow'});if(!r.ok)throw new Error('FilmPapa HTTP '+r.status);return r.text();}
function createFilmpapaAdapter(fetchImpl=globalThis.fetch){if(typeof fetchImpl!=='function')throw new TypeError('Fetch unavailable');return{id:'filmpapa-hd',
 async search(req){const q=[...new Set((req.titles||[]).filter(t=>typeof t==='string'&&t.trim()))],pages=await Promise.all(q.map(t=>get('/page/1/?s='+encodeURIComponent(t),fetchImpl))),map=new Map();for(const html of pages){for(const m of html.matchAll(/<div\b[^>]*class=["'][^"']*movie-preview-content[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)){const b=m[1];if(/class=["'][^"']*serietitle/i.test(b))continue;const tm=b.match(/<span\b[^>]*class=["'][^"']*movie-title[^"']*["'][^>]*>([\s\S]*?)<\/span>/i),a=tm&&tm[1].match(/<a\b[^>]*>/i),release=b.match(/<span\b[^>]*class=["'][^"']*movie-release[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);if(!a||!release)continue;const title=attr(a[0],'title')||strip(tm[1]),yr=year(strip(release[1])),href=attr(a[0],'href');if(!title||!yr||!href)continue;const id=new URL(href,BASE).toString();map.set(id,{id,detailId:id,titles:[title],year:yr,type:'movie',source:'filmpapa-hd'});}}return [...map.values()];},
 async episodes(){return[];},
 async sources(detail){const html=await get(detail.detailId,fetchImpl),out=[];for(const m of html.matchAll(/<iframe\b[^>]*>/gi)){const src=attr(m[0],'src');if(src){const url=new URL(src,detail.detailId).toString();if(/^https?:\/\//i.test(url))out.push({url,title:'FilmPapa beágyazott lejátszó'});}}return out;}
};}
module.exports={createAdapter:createFilmpapaAdapter,createFilmpapaAdapter,year,strip};

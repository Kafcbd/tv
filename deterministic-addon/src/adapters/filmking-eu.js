const BASE='https://filmking.eu';
const HEADERS={accept:'text/html,application/xhtml+xml,*/*;q=0.8',referer:BASE+'/', 'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36'};
function decode(s){return String(s||'').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n));}
function text(s){return decode(String(s||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());}
function attr(t,n){for(const m of String(t||'').matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))if(m[1].toLowerCase()===n.toLowerCase())return decode(m[2]||m[3]||'');return '';}
function year(s){const m=String(s||'').match(/\b(18\d{2}|19\d{2}|20\d{2}|2100)\b/);return m?+m[1]:null;}
async function get(url,fetchImpl){const r=await fetchImpl(new URL(url,BASE).toString(),{headers:HEADERS,redirect:'follow'});if(!r.ok)throw new Error('FilmKing HTTP '+r.status);return r.text();}
function createFilmkingAdapter(fetchImpl=globalThis.fetch){
 if(typeof fetchImpl!=='function')throw new TypeError('Fetch unavailable');
 return {id:'filmking-eu',
  async search(req){const q=[...new Set((req.titles||[]).filter(x=>typeof x==='string'&&x.trim()))],pages=await Promise.all(q.map(t=>get('/?post_type=page&s='+encodeURIComponent(t),fetchImpl))),map=new Map();
   for(const html of pages){for(const m of html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)){const b=m[1],a=b.match(/<a\b[^>]*class=["'][^"']*elementor-post__thumbnail__link[^"']*["'][^>]*>/i),badge=b.match(/<div\b[^>]*class=["'][^"']*elementor-post__badge[^"']*["'][^>]*>([\s\S]*?)<\/div>/i),titleM=b.match(/<h[23]\b[^>]*class=["'][^"']*elementor-post__title[^"']*["'][^>]*>([\s\S]*?)<\/h[23]>/i);if(!a||!badge||!titleM)continue;const y=year(text(badge[1]));if(!y)continue;const title=text(titleM[1]).replace(/\s+\d{4}\s*$/,'').trim(),href=attr(a[0],'href');if(!title||!href)continue;const id=new URL(href,BASE).toString();map.set(id,{id,detailId:id,titles:[title],year:y,type:'movie',source:'filmking-eu'});}}
   return [...map.values()];
  },
  async episodes(){return[];},
  async sources(detail){const html=await get(detail.detailId,fetchImpl),out=[];let providerPage=null;for(const m of html.matchAll(/<a\b[^>]*class=["'][^"']*elementor-button-link[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)){if(/Beküldött linkek/i.test(text(m[1]))){providerPage=new URL(attr(m[0],'href'),detail.detailId).toString();break;}}if(providerPage){const providerHtml=await get(providerPage,fetchImpl);for(const row of providerHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){const link=row[1].match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);if(!link)continue;out.push({url:new URL(link[1],providerPage).toString(),title:text(link[2])||'FilmKing forrás'});}for(const section of providerHtml.matchAll(/<section\b[^>]*class=["'][^"']*ob-is-breaking-bad[^"']*["'][^>]*>([\s\S]*?)<\/section>/gi)){const link=section[1].match(/<a\b[^>]*class=["'][^"']*elementor-button-link[^"']*["'][^>]*>/i);if(link){const href=attr(link[0],'href');if(href)out.push({url:new URL(href,providerPage).toString(),title:'FilmKing külső forrás'});}}}if(!out.length){for(const m of html.matchAll(/<iframe\b[^>]*>/gi)){const src=attr(m[0],'src');if(src)out.push({url:new URL(src,detail.detailId).toString(),title:'FilmKing beágyazott lejátszó'});}}return out.filter(x=>/^https?:\/\//i.test(x.url));}
 };
}
module.exports={createAdapter:createFilmkingAdapter,createFilmkingAdapter,year,text};

const BASE='https://animedrive.hu';
const HEADERS={accept:'text/html,application/xhtml+xml,*/*;q=0.8',referer:BASE+'/', 'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36'};
function decode(s){return String(s||'').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n));}
function strip(s){return decode(String(s||'').replace(/<script\b[\s\S]*?<\/script>/gi,'').replace(/<style\b[\s\S]*?<\/style>/gi,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());}
function attr(t,n){for(const m of String(t||'').matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))if(m[1].toLowerCase()===n.toLowerCase())return decode(m[2]||m[3]||'');return '';}
function year(s){const m=String(s||'').match(/\b(18\d{2}|19\d{2}|20\d{2}|2100)\b/);return m?+m[1]:null;}
async function get(url,fetchImpl){const r=await fetchImpl(new URL(url,BASE).toString(),{headers:HEADERS,redirect:'follow'});if(!r.ok)throw new Error('Animedrive HTTP '+r.status);return r.text();}
function createAnimedriveAdapter(fetchImpl=globalThis.fetch){
 if(typeof fetchImpl!=='function')throw new TypeError('Fetch unavailable');
 return {id:'animedrive',
  async search(req){const q=[...new Set((req.titles||[]).filter(x=>typeof x==='string'&&x.trim()))],pages=await Promise.all(q.map(t=>get('/search/?q='+encodeURIComponent(t)+'&sort=ujak',fetchImpl))),out=new Map();
   for(const html of pages){for(const m of html.matchAll(/<div\b[^>]*class=["'][^"']*col-6[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)){const card=m[1],a=card.match(/<a\b[^>]*class=["'][^"']*nk-image-box-link[^"']*["'][^>]*>/i);if(!a)continue;const href=attr(a[0],'href'),titleM=card.match(/<h3\b[^>]*class=["'][^"']*card__title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i);if(!href||!titleM)continue;const title=strip(titleM[1]),detail=await get(href,fetchImpl),specs={};for(const row of detail.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){const cells=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x=>strip(x[1]));if(cells.length>=2)specs[cells[0].toLowerCase()]=cells[1];}
    const type=specs['típus:']==='Film'?'movie':specs['típus:']==='Sorozat'?'series':null,yr=year(specs['kiadás:']);const watch=detail.match(/<a\b[^>]*aria-label=["']LINK["'][^>]*>/i);const watchUrl=watch?attr(watch[0],'href'):null;if(!type||!yr||!watchUrl)continue;const id=new URL(watchUrl,BASE).toString();out.set(id,{id,detailId:id,titles:[title],year:yr,type,source:'animedrive'});}}
   return [...out.values()];
  },
  async episodes(show,req){const html=await get(show.detailId,fetchImpl),out=[];for(const m of html.matchAll(/<a\b[^>]*class=["'][^"']*episode-item[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)){const title=strip(m[1]),href=attr(m[0],'href'),se=title.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i)||title.match(/(\d+)\s*\.?\s*évad[\s\S]*?(\d+)\s*\.?\s*rész/i);if(!href||!se)continue;const season=se.length===3?+se[1]:+se[1],episode=se.length===3?+se[2]:+se[2];out.push({id:new URL('/watch/'+href,BASE).toString(),detailId:new URL('/watch/'+href,BASE).toString(),season,episode,titles:[title],year:show.year,type:'series'});}return out.filter(e=>e.season===req.season&&e.episode===req.episode);},
  async sources(detail,episode){const page=detail.type==='movie'?detail.detailId:episode&&episode.detailId;if(!page)return[];const html=await get(page,fetchImpl),im=html.match(/<iframe\b[^>]*>/i);if(!im)return[];const src=attr(im[0],'src');if(!src)return[];const embed=await get(src,fetchImpl),out=[];for(const m of embed.matchAll(/src:\s*'((?:\\.|[^'])*)',\s*type:\s*'video\/mp4',\s*size:\s*(\d+)/g)){const url=m[1].replace(/\\\//g,'/').replace(/\\'/g,"'");if(/^https?:\/\//i.test(url))out.push({url,title:m[2]+'p',quality:+m[2]});}return out;}
 };
}
module.exports={createAdapter:createAnimedriveAdapter,createAnimedriveAdapter,year,strip};

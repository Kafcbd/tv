const { resolveAnyEmbed } = require('../utils/hosters');
const { createSourcePageContext } = require('../matching/source-page');
const { getSearchTitleVariants, normalizeSearchTitle } = require('../utils/search-terms');
/**
 * OnlineFilmekIngyen1.com Scraper
 * Uses DooPlay search, REST API (dooplayer/v2) and AJAX player options to resolve video sources (Videa, VOE, Filemoon, etc.).
 */

const { isValidRuntime, checkPageMetadata, isTitleMatch } = require('./videa');

function normalize(str) {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDbMoviesSourceHashes(html) {
  const blocks = [...String(html || '').matchAll(/<a\b[^>]*class=["'][^"']*\besd-item\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi)];
  const out = [], seen = new Set();
  for (const block of blocks) {
    const match = block[0].match(/\bdata-hash=["']([^"']+)["']/i);
    if (match && !seen.has(match[1])) { seen.add(match[1]); out.push(match[1]); }
  }
  return out;
}

function findBestDooPlayItem(results, meta) {
  if (!results || typeof results !== 'object') return null;
  const targetYear = meta.year ? parseInt(meta.year, 10) : null;
  const isSeries = Boolean(meta.season);

  let bestItem = null;
  let bestScore = -1;

  for (const key of Object.keys(results)) {
    const item = results[key];
    if (!item) continue;
    const itemUrl = item.permalink || item.url;
    if (!itemUrl) continue;
    const isTvShow = item.type === 'dbmvs-tvshows' || itemUrl.includes('/tvshows/');
    if (isSeries && !isTvShow) continue;
    if (!isSeries && isTvShow) continue;

    const normalizedItemTitle = normalizeSearchTitle(item.title);
    const titleTargets = new Set(getSearchTitleVariants(meta).map(normalizeSearchTitle));
    const titleWithoutYear = normalizedItemTitle.replace(/\b(?:19|20)\d{2}\b/g, '').replace(/\s+/g, ' ').trim();
    const exactTitle = titleTargets.has(normalizedItemTitle) || titleTargets.has(titleWithoutYear);
    const titleMatches = exactTitle || isTitleMatch(meta.hungarianTitle, item.title, meta.year, isSeries) ||
      (meta.englishTitle && isTitleMatch(meta.englishTitle, item.title, meta.year, isSeries));
    if (!titleMatches) continue;

    const itemYear = item.extra?.date ? parseInt(item.extra.date, 10) : item.date ? parseInt(item.date, 10) : null;
    let score = exactTitle ? 200 : 100;

    if (targetYear && itemYear) {
      const diff = Math.abs(targetYear - itemYear);
      if (!isSeries && diff > 1) continue;
      if (diff === 0) score += 50;
      else if (diff <= 1) score += 20;
      else score -= 70;
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = { ...item, url: itemUrl, extra: item.extra || { date: item.date } };
    }
  }

  return bestScore >= 100 ? bestItem : null;
}
function formatHosterStream(embedUrl, movieTitle, providerName = 'OnlineFilmek') {
  const locLower = embedUrl.toLowerCase();
  let hosterName = 'Hoster';
  let height = 720;
  let finalUrl = embedUrl.replace(/&amp;/g, '&');

  if (locLower.includes('filemoon')) {
    const fmMatch = embedUrl.match(/filemoon\.(?:sx|to|nl|wf|com)\/(?:e\/|d\/)?([a-zA-Z0-9]+)/i);
    hosterName = 'Filemoon';
    if (fmMatch) finalUrl = `https://filemoon.sx/e/${fmMatch[1]}`;
  } else if (locLower.includes('voe.sx') || locLower.includes('voe-network') || locLower.includes('voe.')) {
    const voeMatch = embedUrl.match(/voe\.(?:sx|net|to)\/(?:e\/)?([a-zA-Z0-9]+)/i);
    hosterName = 'VOE';
    if (voeMatch) finalUrl = `https://voe.sx/e/${voeMatch[1]}`;
  } else if (locLower.includes('vidmoly')) {
    const molyMatch = embedUrl.match(/vidmoly\.(?:to|me|net)\/(?:embed-|w\/)?([a-zA-Z0-9]+)/i);
    hosterName = 'Vidmoly';
    if (molyMatch) finalUrl = `https://vidmoly.to/embed-${molyMatch[1]}.html`;
  } else if (locLower.includes('streamruby') || locLower.includes('rubystream')) {
    const rubyMatch = embedUrl.match(/(?:streamruby|rubystream)\.(?:com|net)\/(?:embed-|e\/)?([a-zA-Z0-9]+)/i);
    hosterName = 'StreamRuby';
    if (rubyMatch) finalUrl = `https://streamruby.com/embed-${rubyMatch[1]}.html`;
  } else if (locLower.includes('streamwish')) {
    const wishMatch = embedUrl.match(/streamwish\.(?:to|com)\/(?:e\/)?([a-zA-Z0-9]+)/i);
    hosterName = 'Streamwish';
    if (wishMatch) finalUrl = `https://streamwish.to/e/${wishMatch[1]}`;
  } else if (locLower.includes('dood')) {
    hosterName = 'DoodStream';
  } else if (locLower.includes('mixdrop')) {
    hosterName = 'Mixdrop';
  } else {
    try {
      const u = new URL(embedUrl);
      hosterName = u.hostname.replace(/^www\./, '');
    } catch (e) {}
  }

  const qualBadge = height >= 1080 ? '1080p FHD' : '720p HD';
  return {
    name: `[HU] ${providerName} (${hosterName}) ${qualBadge}`,
    title: `${movieTitle} [${qualBadge}]\n🇭🇺 ${providerName} / ${hosterName} • Szinkron • Közvetlen Lejátszó`,
    url: finalUrl,
    playerUrl: finalUrl,
    quality: height >= 1080 ? '1080p' : '720p',
    height,
    source: providerName.toLowerCase(),
    behaviorHints: { bingeGroup: `hu-${providerName.toLowerCase()}-${hosterName.toLowerCase()}` }
  };
}

async function resolveDooPlayPlayer(post, nume, type, referer, resolverContext = null) {
  // 1. Try modern wp-json/dooplayer/v2/ endpoint first (super fast)
  try {
    const v2Url = `https://www.onlinefilmekingyen1.com/wp-json/dooplayer/v2/${post}/${type}/${nume}`;
    const res = await fetch(v2Url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Referer': resolverContext?.sourcePage?.url || referer
      },
      signal: AbortSignal.timeout(4000)
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.embed_url) return data.embed_url;
    }
  } catch (err) {}

  // 2. Fallback to admin-ajax.php
  try {
    const body = new URLSearchParams({
      action: 'doo_player_ajax',
      post: post.toString(),
      nume: nume.toString(),
      type: type || 'movie'
    });

    const res = await fetch('https://www.onlinefilmekingyen1.com/wp-admin/admin-ajax.php', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': referer,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
      },
      body: body.toString(),
      signal: AbortSignal.timeout(4000)
    });

    if (res.ok) {
      const data = await res.json();
      return data?.embed_url || null;
    }
  } catch (err) {}

  return null;
}

async function resolveDbMoviesSourceHash(hash, referer) {
  const url = 'https://www.onlinefilmekingyen1.com/wp-json/dbmovies/v1/sources/go/' + encodeURIComponent(hash);
  try {
    const response = await fetch(url, { headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36',
      'Accept': 'application/json, text/html, */*', 'Referer': referer,
      'Origin': 'https://www.onlinefilmekingyen1.com', 'X-Requested-With': 'XMLHttpRequest'
    }, signal: AbortSignal.timeout(5000), redirect: 'follow' });
    if (!response.ok) return null;
    const body = await response.text();
    try {
      const data = JSON.parse(body);
      const candidate = data.url || data.embed_url || data.embed || data.src;
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate;
    } catch {}
    const iframe = body.match(/<(?:iframe|source)\b[^>]*(?:src|data-src)=["']([^"']+)["']/i);
    if (iframe) return iframe[1].replace(/&amp;/g, '&');
    const direct = body.match(/https?:\/\/[^"'\s<>]+/i);
    return direct ? direct[0].replace(/&amp;/g, '&') : null;
  } catch { return null; }
}

async function scrapeOnlineFilmek(meta) {
  const streams = [];
  const hu = meta.hungarianTitle || meta.englishTitle;
  if (!hu) return streams;
  const searchTerms = [];
  for (const title of getSearchTitleVariants(meta)) {
    searchTerms.push(title);
    if (meta.year) searchTerms.push(title + ' ' + meta.year);
  }

  const seenUrls = new Set();
  const seenPages = new Set();

  for (const term of searchTerms) {
    try {
      let itemUrl = null;
      let postTitle = '';
      let postYear = null;
      let searchMatched = false;

      // 1. DooPlay search API with title & year verification
      const apiUrl = `https://www.onlinefilmekingyen1.com/wp-json/dbmovies/v1/search?keyword=${encodeURIComponent(term)}`;
      try {
        const apiRes = await fetch(apiUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Referer': 'https://www.onlinefilmekingyen1.com/'
          },
          signal: AbortSignal.timeout(4000)
        });
        if (apiRes.ok) {
          const results = await apiRes.json();
          const matched = findBestDooPlayItem(results?.posts || results, meta);
          if (matched) {
            itemUrl = matched.url;
            postTitle = matched.title;
            postYear = matched.extra?.date ? parseInt(matched.extra.date, 10) : null;
            searchMatched = true;
          }
        }
      } catch (e) {
        // Fallback to standard WP search
      }

      // 2. Fallback search via HTML if API failed
      if (!itemUrl) {
        const wpSearchUrl = `https://www.onlinefilmekingyen1.com/?s=${encodeURIComponent(term)}`;
        const wpRes = await fetch(wpSearchUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
          },
          signal: AbortSignal.timeout(4000)
        });
        if (wpRes.ok) {
          const wpHtml = await wpRes.text();
          const resultBlocks = [...wpHtml.matchAll(/<article[^>]*>([\s\S]*?)<\/article>/gi)];
          const targetYear = meta.year ? parseInt(meta.year, 10) : null;
          for (const rb of resultBlocks) {
            const blockHtml = rb[1];
            const tMatch = blockHtml.match(/<div class="title">\s*<a href="([^"]+)">([^<]+)<\/a>/i);
            if (!tMatch) continue;
            const mUrl = tMatch[1];
            const mTitle = tMatch[2];
            const yMatch = blockHtml.match(/<span class="year">\s*(\d{4})\s*<\/span>/i);
            const mYear = yMatch ? parseInt(yMatch[1], 10) : null;

            if (!meta.season && targetYear && mYear && Math.abs(mYear - targetYear) > 1) {
              continue;
            }

            const normMTitle = normalize(mTitle);
            const normHu = normalize(hu);
            if (isTitleMatch(hu, mTitle, meta.year, Boolean(meta.season))) {
              itemUrl = mUrl;
              postTitle = mTitle;
              postYear = mYear;
              searchMatched = true;
              break;
            }
          }
        }
      }

      if (!itemUrl) continue;

      // If it's a TV series, convert show url to episode url
      let targetUrl = itemUrl;
      if (meta.season && meta.episode) {
        const slugMatch = itemUrl.match(/\/tvshows\/([^/]+)\//);
        if (slugMatch) {
          const slug = slugMatch[1];
          targetUrl = `https://www.onlinefilmekingyen1.com/episodes/${slug}-${meta.season}x${meta.episode}/`;
        }
      }

      if (seenPages.has(targetUrl)) continue;
      seenPages.add(targetUrl);
      const pageRes = await fetch(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        },
        signal: AbortSignal.timeout(5000)
      });
      if (!pageRes.ok) continue;

      const pageHtml = await pageRes.text();
      const pageCheck = !meta.season ? checkPageMetadata(pageHtml, meta) : null;
      if (!meta.season && !pageCheck.match) continue;
      const titleTag = pageHtml.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || pageHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const htmlTitle = titleTag ? titleTag[1].replace(/&amp;/gi, '&').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
      const sourceTitle = postTitle || htmlTitle;
      const titleMatched = isTitleMatch(hu, sourceTitle, meta.year, Boolean(meta.season)) || (meta.englishTitle && isTitleMatch(meta.englishTitle, sourceTitle, meta.year, Boolean(meta.season)));
      const episodeRoute = meta.season && meta.episode && new RegExp('/episodes/[^/]+-' + meta.season + 'x' + meta.episode + '/?', 'i').test(targetUrl);
      const sourceContext = createSourcePageContext({ sourceId: 'onlinefilmek', url: targetUrl, title: sourceTitle, meta, pageLoaded: true, titleMatched: Boolean(titleMatched || searchMatched), season: meta.season, episode: meta.episode, seasonMatched: Boolean(episodeRoute), episodeMatched: Boolean(episodeRoute), yearMatched: Boolean(pageCheck?.match || (postYear && meta.year && Math.abs(postYear - Number(meta.year)) <= 1)) });

      // New DBMovies player: source cards expose opaque hashes rather than DooPlay data-post/data-nume attributes.
      const sourceHashes = extractDbMoviesSourceHashes(pageHtml);
      for (const hash of sourceHashes) {
        const embedUrl = await resolveDbMoviesSourceHash(hash, targetUrl);
        if (!embedUrl || seenUrls.has(embedUrl)) continue;
        seenUrls.add(embedUrl);
        const resolved = await resolveAnyEmbed(embedUrl, sourceContext);
        for (const stream of resolved || []) {
          const key = stream.url || embedUrl;
          if (seenUrls.has(key)) continue;
          seenUrls.add(key);
          streams.push({ ...stream, source: stream.source || 'onlinefilmek', sourcePage: stream.sourcePage || { ...sourceContext.sourcePage }, embed: stream.embed || { provider: (() => { try { return new URL(embedUrl).hostname; } catch { return 'embed'; } })(), title: '', url: embedUrl } });
        }
      }

      // Legacy DooPlay fallback for older pages.
      const optionMatches = [...pageHtml.matchAll(/data-type=['"]([^'"]+)['"]\s+data-post=['"]([^'"]+)['"]\s+data-nume=['"]([^'"]+)['"]/g)];
      const embedUrls = await Promise.all(
        optionMatches
          .filter(m => m[3] !== 'trailer')
          .slice(0, 5)
          .map(m => resolveDooPlayPlayer(m[2], m[3], m[1], targetUrl, sourceContext).catch(() => null))
      );

      await Promise.allSettled(embedUrls.map(async (embedUrl) => {
        if (!embedUrl || seenUrls.has(embedUrl)) return;
        seenUrls.add(embedUrl);
        const resolved = await resolveAnyEmbed(embedUrl, sourceContext);
        for (const stream of resolved || []) {
          const key = stream.url || embedUrl;
          if (seenUrls.has(key)) continue;
          seenUrls.add(key);
          streams.push({ ...stream, source: stream.source || 'onlinefilmek', sourcePage: stream.sourcePage || { ...sourceContext.sourcePage }, embed: stream.embed || { provider: (() => { try { return new URL(embedUrl).hostname; } catch { return 'embed'; } })(), title: '', url: embedUrl } });
        }
        if ((!resolved || !resolved.length) && (embedUrl.includes('.mp4') || embedUrl.includes('.m3u8'))) {
          streams.push({
            name: '[HU] OnlineFilmek 720p HD',
            title: (sourceContext.sourcePage.title || hu) + '\n🇭🇺 OnlineFilmekIngyen • 720p HD • Szinkron',
            url: embedUrl, quality: '720p', height: 720, source: 'onlinefilmek',
            sourcePage: { ...sourceContext.sourcePage },
            embed: { provider: 'direct', title: '', url: embedUrl }
          });
        }
      }));

      if (streams.length > 0) break;
    } catch (e) {
      // Continue
    }
  }

  return streams;
}

module.exports = {
  scrapeOnlineFilmek,
  findBestDooPlayItem,
  extractDbMoviesSourceHashes,
  resolveDbMoviesSourceHash
};

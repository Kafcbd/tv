/**
 * Filmezek.com Scraper
 * Uses Filmezek's fast JSON autocomplete API (searchinput.php) and extracts Videa/OK.ru direct streams.
 */

const {
  extractVideaStreams,
  extractVideaFCodeStreams,
  isTitleMatch,
  isValidRuntime,
  checkPageMetadata
} = require('./videa');

const OKRU_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const { createSourcePageContext } = require('../matching/source-page');
const { getSearchTitleVariants, normalizeSearchTitle } = require('../utils/search-terms');

function getFilmezekItemYear(item) {
  const direct = parseInt(item.MovieYear || item.year || '', 10);
  if (!Number.isNaN(direct) && direct > 1800) return direct;
  const coverYear = String(item.MovieCover || '').match(/(?:19|20)\d{2}/);
  return coverYear ? parseInt(coverYear[0], 10) : null;
}

function scoreFilmezekItem(item, meta) {
  const title = normalizeSearchTitle(item.MovieTitle || item.value || item.label || '');
  const clean = title.replace(/\b(?:19|20)\d{2}\b/g, '').replace(/\s+/g, ' ').trim();
  const targets = new Set(getSearchTitleVariants(meta).map(normalizeSearchTitle));
  const imdb = Boolean(meta.imdbId && String(item.MovieCover || '').toLowerCase().includes(String(meta.imdbId).toLowerCase()));
  const exact = targets.has(title) || targets.has(clean);
  if (!imdb && !exact) return null;
  const year = getFilmezekItemYear(item), targetYear = parseInt(meta.year || '', 10);
  if (!meta.season && targetYear && year && Math.abs(year - targetYear) > 1) return null;
  return (imdb ? 2000 : 1000) + (year && targetYear ? (year === targetYear ? 250 : 100) : 0);
}

/**
 * Extracts smooth, non-buffering HLS track playlists & direct MP4 streams from OK.ru embed URLs.
 *
 * Why OK.ru previously buffered every 5 seconds:
 * 1. OK.ru's progressive MP4 URLs (ct=0, meta.videos) include `&pr=10` in the HMAC signature, which
 *    throttles a single long-lived TCP connection after the initial 10-second burst (~0.5-1.1 MB/s).
 * 2. OK.ru's master HLS playlist (`video.m3u8` / `ondemandHls`) puts 144p/480p first, causing ExoPlayer/Nuvio
 *    to switch resolution and flush the decoder every 5 seconds.
 * 3. Solution: Extract the locked single-resolution HLS sub-playlists (`.../fn/track.m3u8` and
 *    `.../type/5/.../video/index.m3u8`). Each 3-9s `.ts` segment is fetched as a separate HTTP request
 *    that receives the full unthrottled burst speed (5-9 MB/s) while locking resolution from second 0.
 */
async function extractOkRuStreams(embedUrl, providerName = 'Filmezek', mediaMeta = null) {
  const { extractOkRuStreams: resolveOkRu } = require('../utils/okru');
  return resolveOkRu(embedUrl, providerName, mediaMeta);
}

/**
 * Extracts Videa streams from any Videa embed URL (supports both v= and f= formats)
 */
async function resolveVideaEmbed(embedUrl, resolverContext = null) {
  let clean = embedUrl.replace(/&amp;/g, '&');
  if (clean.startsWith('//')) clean = 'https:' + clean;

  // 1. Check standard v=<16-char-vcode> or /videok/...-<16-char-vcode>
  const vMatch = clean.match(/(?:[?&]v=|[-/])([a-zA-Z0-9]{16})(?:[?&#]|$)/);
  if (vMatch) {
    const data = await extractVideaStreams(vMatch[1], resolverContext || 'Filmezek');
    if (data && data.sources && data.sources.length > 0) {
      return data.sources;
    }
  }

  // 2. Check f=<fcode> format (e.g. f=8.2720056.2191928.0)
  const fMatch = clean.match(/[?&]f=([0-9.]+)/);
  if (fMatch) {
    const fData = await extractVideaFCodeStreams(fMatch[1], resolverContext || 'Filmezek');
    if (fData && fData.sources && fData.sources.length > 0) {
      return fData.sources;
    }
  }

  // 3. Fallback: fetch the player HTML and look for canonical vcode inside
  try {
    const res = await fetch(clean, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Referer': 'https://filmezek.com/'
      },
      signal: AbortSignal.timeout(5000)
    });
    if (res.ok) {
      const html = await res.text();
      const canonicalMatch = html.match(/[-/]([a-zA-Z0-9]{16})(?:["'?&#]|$)/);
      if (canonicalMatch) {
        const data = await extractVideaStreams(canonicalMatch[1], resolverContext || 'Filmezek');
        if (data && data.sources) return data.sources;
      }
    }
  } catch (e) {}

  return [];
}

async function scrapeFilmezek(meta) {
  const streams = [];
  const hu = meta.hungarianTitle || meta.englishTitle;
  if (!hu) return streams;
  const searchTerms = getSearchTitleVariants(meta);
  const targetYear = meta.year ? parseInt(meta.year, 10) : null;
  const seenUrls = new Set();

  for (const term of searchTerms) {
    try {
      const searchUrl = `https://filmezek.com/searchinput.php?searchType=1&term=${encodeURIComponent(term)}`;
      const res = await fetch(searchUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(5000)
      });
      if (!res.ok) continue;

      const items = await res.json();
      if (!Array.isArray(items) || items.length === 0) continue;

      const isSeries = Boolean(meta.season);
      let matchingItems;
      if (isSeries) {
        matchingItems = items.filter(it => it.type === 'online-sorozatok' &&
          isTitleMatch(hu, it.MovieTitle || it.value || it.label || '', meta.year, true) &&
          (!meta.season || String(it.MovieTitle || '').includes(String(meta.season) + '.')));
      } else {
        matchingItems = items
          .filter(it => it.type === 'online-filmek' || !it.type)
          .map(item => ({ item, score: scoreFilmezekItem(item, meta) }))
          .filter(entry => entry.score !== null)
          .sort((a, b) => b.score - a.score)
          .map(entry => entry.item);
      }
      if (matchingItems.length === 0) continue;
      for (const matchingItem of matchingItems.slice(0, 5)) {
        const pageType = matchingItem.type || (meta.season ? 'online-sorozatok' : 'online-filmek');
        const itemUrl = `https://filmezek.com/${pageType}/${matchingItem.MovieSlug}/`;

        const pageRes = await fetch(itemUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: AbortSignal.timeout(6000)
        });
        if (!pageRes.ok) continue;

        const pageHtml = await pageRes.text();

        // Check IMDb ID and release year on detail page HTML.
        const pageCheck = !isSeries ? checkPageMetadata(pageHtml, meta) : null;
        if (!isSeries && !pageCheck.match) continue;
        const itemYear = !isSeries ? getFilmezekItemYear(matchingItem) : null;
        const yearVerified = Boolean(targetYear && itemYear && Math.abs(itemYear - targetYear) <= 1) || Boolean(pageCheck?.verified && pageCheck?.match);
        const imdbMatched = Boolean(meta.imdbId && matchingItem.MovieCover && matchingItem.MovieCover.includes(meta.imdbId));
        const resultTitleMatched = imdbMatched || isTitleMatch(hu, matchingItem.MovieTitle || '', meta.year, isSeries) ||
          (meta.englishTitle && isTitleMatch(meta.englishTitle, matchingItem.MovieTitle || '', meta.year, isSeries));
        const episodeText = String(matchingItem.MovieTitle || '') + ' ' + pageHtml.slice(0, 12000);
        const episodeMatch = episodeText.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i) || episodeText.match(/\b(\d{1,2})\s*[xX]\s*(\d{1,3})\b/) || episodeText.match(/\b(\d{1,2})\.?\s*évad\s*(\d{1,3})\.?\s*rész\b/i);
        const episodeVerified = Boolean(isSeries && episodeMatch && Number(episodeMatch[1]) === Number(meta.season) && Number(episodeMatch[2]) === Number(meta.episode));
        const sourceContext = createSourcePageContext({ sourceId: 'filmezek', url: itemUrl, title: matchingItem.MovieTitle || hu, meta, pageLoaded: true, titleMatched: Boolean(resultTitleMatched), season: meta.season, episode: meta.episode, seasonMatched: episodeVerified, episodeMatched: episodeVerified, yearMatched: yearVerified });

        // Extract embed urls from data-url attributes and iframes
        const dataUrls = [...pageHtml.matchAll(/data-url=["']([^"']+)["']/g)].map(m => m[1]);
        const iframes = [...pageHtml.matchAll(/<iframe[^>]+src=["']([^"']+)["']/g)].map(m => m[1]);
        const allEmbeds = [...new Set([...dataUrls, ...iframes])];

        // Resolve Videa embeds and OK.ru HLS tracks in parallel for speed
        const videaEmbeds = allEmbeds.filter(e => e.includes('videa.hu')).slice(0, 4);
        const okEmbeds = allEmbeds.filter(e => e.includes('ok.ru/videoembed/') || e.includes('ok.ru/video/')).slice(0, 5);

        const [videaResults, okResults] = await Promise.all([
          Promise.all(videaEmbeds.map(embed => resolveVideaEmbed(embed, sourceContext).catch(() => []))),
          Promise.all(okEmbeds.map(embed => extractOkRuStreams(embed, sourceContext).catch(() => [])))
        ]);

        for (const vSources of videaResults) {
          for (const vs of vSources) {
            if (vs.duration && vs.duration > 0 && vs.duration < (isSeries ? 480 : 2400)) continue;
            if (seenUrls.has(vs.url)) continue;
            seenUrls.add(vs.url);

            const qualLabel = vs.height >= 1080 ? '1080p FHD' : vs.height >= 720 ? '720p HD' : `${vs.height}p`;
            streams.push({
              name: `[HU] Filmezek (Videa) ${qualLabel}`,
              title: `${matchingItem.MovieTitle}\n🇭🇺 Filmezek.com (Videa) • ${qualLabel} • Szinkron`,
              url: vs.url,
              quality: vs.height >= 1080 ? '1080p' : vs.height >= 720 ? '720p' : '480p',
              height: vs.height,
              source: 'filmezek',
              sourcePage: { ...sourceContext.sourcePage },
              embed: { provider: 'videa', title: vs.videoTitle || '', url: '' },
              yearVerified,
              behaviorHints: { bingeGroup: `hu-filmezek-videa-${qualLabel}` }
            });
          }
        }

        for (const okStreams of okResults) {
          for (const os of okStreams) {
            if (seenUrls.has(os.url)) continue;
            seenUrls.add(os.url);
            os.yearVerified = yearVerified;
            streams.push(os);
          }
        }

        if (streams.length > 0) break;
      }

      if (streams.length > 0) break;
    } catch (e) {
      // Continue to next search term
    }
  }

  return streams;
}

module.exports = {
  scrapeFilmezek,
  scoreFilmezekItem,
  getFilmezekItemYear,
  extractOkRuStreams,
  resolveVideaEmbed
};

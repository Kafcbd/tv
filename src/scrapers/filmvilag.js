/**
 * Filmvilag2 Scraper (onlinefilmvilag2.eu)
 * Extracts 1080p and 720p direct streams from Filmvilag2 articles (Videa, Indavideo, OK.ru).
 */

const { extractVideaStreams, isTitleMatch, isValidRuntime, checkPageMetadata } = require('./videa');
const { extractIndavideoStreams } = require('./indavideo');
const { resolveVideaEmbed, extractOkRuStreams } = require('./filmezek');
const { resolveAnyEmbed } = require('../utils/hosters');
const { createSourcePageContext } = require('../matching/source-page');

function normalize(str) {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function scrapeFilmvilag(meta) {
  const streams = [];
  const hu = meta.hungarianTitle || meta.englishTitle;
  if (!hu) return streams;

  const searchQueries = [hu];
  const strippedHu = hu.replace(/^(?:A|Az)\s+/i, '');
  if (strippedHu !== hu) searchQueries.push(strippedHu);
  if (meta.englishTitle && normalize(meta.englishTitle) !== normalize(hu)) {
    searchQueries.push(meta.englishTitle);
  }

  const seenUrls = new Set();

  for (const q of searchQueries) {
    try {
      const body = new URLSearchParams({
        uid: '1504382',
        key: q
      }).toString();

      const searchRes = await fetch('https://katalog.estranky.cz/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Referer': 'https://onlinefilmvilag2.eu/'
        },
        body,
        signal: AbortSignal.timeout(4500)
      });
      if (!searchRes.ok) continue;

      const searchHtml = await searchRes.text();
      const rawLinks = [...searchHtml.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)]
        .map(m => ({
          url: m[1].replace('http://', 'https://'),
          title: m[2].replace(/<[^>]+>/g, '').trim()
        }))
        .filter(l => l.url.includes('.html') && !l.url.includes('filmkeres-es-hibas-link') && !l.title.startsWith('http'));

      // Deduplicate by article URL
      const seenArticleUrls = new Set();
      const links = [];
      for (const l of rawLinks) {
        if (!seenArticleUrls.has(l.url)) {
          seenArticleUrls.add(l.url);
          links.push(l);
        }
      }

      if (links.length === 0) continue;

      const isSeries = Boolean(meta.season);
      const qualityPriority = title => /(?:4k|2160p)/i.test(title) ? 3
        : /(?:1080p|fhd)/i.test(title) ? 2
        : /720p|hd/i.test(title) ? 1 : 0;
      const candidates = links
        .filter(item => {
          const cleanT = item.title.replace(/\(\s*(?:FHD|HD|SD|CAM|HUN|Sub)\s*\)/gi, '').trim();
          return isTitleMatch(hu, cleanT, meta.year, isSeries) ||
                 (meta.englishTitle && isTitleMatch(meta.englishTitle, cleanT, meta.year, isSeries));
        })
        .sort((a, b) => qualityPriority(b.title) - qualityPriority(a.title))
        .slice(0, 4);

      await Promise.all(candidates.map(async (item) => {
        try {
          const artRes = await fetch(item.url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            signal: AbortSignal.timeout(5000)
          });
          if (!artRes.ok) return;

          const artHtml = await artRes.text();
          const pageCheck = !isSeries ? checkPageMetadata(artHtml, meta) : null;
          if (!isSeries && !pageCheck.match) return;
          const iframeMatches = [...artHtml.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)];
          let iframes = iframeMatches.map(m => m[1]);

          // Season articles can contain one embed per episode. Resolve only the requested
          // episode, preferring an explicit episode marker near the iframe and otherwise
          // using the embed's ordinal position in the season article.
          if (isSeries && meta.episode !== undefined && meta.episode !== null) {
            const episodeNumber = Number(String(meta.episode).match(/\d+/)?.[0]);
            if (Number.isInteger(episodeNumber) && episodeNumber > 0) {
              const supported = iframeMatches.map((match, index) => ({
                src: match[1],
                index,
                before: artHtml.slice(Math.max(0, match.index - 700), match.index)
              })).filter(item => /videa\.hu|embed\.indavideo\.hu\/player\/video\/|ok\.ru/i.test(item.src));
              const explicit = supported.find(item => {
                const context = item.before.slice(-500);
                const season = Number(meta.season);
                const episode = Number(episodeNumber);
                const se = new RegExp('\\\\bS0?' + season + '\\\\s*E0?' + episode + '\\\\b', 'i');
                const hu = new RegExp('\\\\b' + season + '\\\\.?\\\\s*évad\\\\s*' + episode + '\\\\.?\\\\s*rész\\\\b', 'i');
                const x = new RegExp('\\\\b' + season + '\\\\s*[xX]\\\\s*' + episode + '\\\\b', 'i');
                return se.test(context) || hu.test(context) || x.test(context);
              });
              const selected = explicit || supported[episodeNumber - 1];
              if (!selected) return;
              iframes = [selected.src];
            }
          }

          const articleTitle = item.title.replace(/\\(\\s*(?:FHD|HD|SD|CAM|HUN|Sub)\\s*\\)/gi, '').trim();
          const articleTitleMatched = isTitleMatch(hu, articleTitle, meta.year, isSeries) || (meta.englishTitle && isTitleMatch(meta.englishTitle, articleTitle, meta.year, isSeries));
          const selectedEpisodeEvidence = !isSeries || iframeMatches.some(match => {
            const n = Number(String(meta.episode).match(/\\d+/)?.[0]);
            if (!Number.isInteger(n) || n < 1) return false;
            const before = artHtml.slice(Math.max(0, match.index - 700), match.index).slice(-500);
            return new RegExp('(?:S\\\\d{1,2}\\\\s*E|(?:episode|epiz[oó]d|r[eé]sz)\\\\s*[:.#-]?\\\\s*)0?' + n + '(?!\\\\d)', 'i').test(before) || new RegExp('(?:^|[^\\\\d])' + String(n).padStart(2, '0') + '\\\\s*\\\\.', 'i').test(before);
          });
          const sourceContext = createSourcePageContext({ sourceId: 'filmvilag2', url: item.url, title: articleTitle, meta, pageLoaded: true, titleMatched: Boolean(articleTitleMatched), season: meta.season, episode: meta.episode, seasonMatched: Boolean(isSeries && selectedEpisodeEvidence), episodeMatched: Boolean(isSeries && selectedEpisodeEvidence), yearMatched: Boolean(pageCheck?.match) });

          for (const ifr of iframes) {
            let iframeSrc = ifr.startsWith('//') ? 'https:' + ifr : ifr;

            // 1. Videa embed (supports both v= and f=)
            if (iframeSrc.includes('videa.hu')) {
              const vSources = await resolveVideaEmbed(iframeSrc, sourceContext);
              for (const vs of vSources) {
                if (!isValidRuntime(vs.duration, meta)) continue;
                if (seenUrls.has(vs.url)) continue;
                seenUrls.add(vs.url);
                const qualLabel = vs.height >= 1080 ? '1080p FHD' : vs.height >= 720 ? '720p HD' : `${vs.height}p`;
                streams.push({
                  name: `[HU] Filmvilág2 ${qualLabel}`,
                  title: `${item.title}\n🇭🇺 Filmvilág2 (Videa) • ${qualLabel} • Szinkron`,
                  url: vs.url,
                  quality: vs.height >= 1080 ? '1080p' : vs.height >= 720 ? '720p' : '480p',
                  height: vs.height,
                  source: 'filmvilag2',
                  sourcePage: { ...sourceContext.sourcePage },
                  embed: { provider: 'videa', title: vs.videoTitle || '', url: iframeSrc },
                  yearVerified: Boolean(pageCheck?.match)
                });
              }
              continue;
            }

            // 2. Indavideo embed
            if (iframeSrc.includes('embed.indavideo.hu/player/video/')) {
              const ihashMatch = iframeSrc.match(/video\/([a-zA-Z0-9]+)/);
              if (ihashMatch) {
                const ihash = ihashMatch[1];
                const iData = await resolveAnyEmbed(iframeSrc, sourceContext);
                if (iData && !isValidRuntime(iData.duration, meta)) continue;
                const iStreams = iData || [];
                for (const is of iStreams) {
                  if (seenUrls.has(is.url)) continue;
                  seenUrls.add(is.url);
                  streams.push({ ...is, source: 'filmvilag2', yearVerified: Boolean(pageCheck?.match) });
                }
              }
              continue;
            }

            // 3. OK.ru embed
            if (iframeSrc.includes('ok.ru')) {
              const okStreams = await extractOkRuStreams(iframeSrc, sourceContext);
              for (const os of okStreams) {
                if (seenUrls.has(os.url)) continue;
                seenUrls.add(os.url);
                os.source = 'filmvilag2';
                os.yearVerified = Boolean(pageCheck?.match);
                streams.push(os);
              }
            }
          }
        } catch (e) {}
      }));

      if (streams.length > 0) break;
    } catch (err) {
      // Continue
    }
  }

  return streams;
}

module.exports = {
  scrapeFilmvilag
};

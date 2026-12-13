/**
 * JobbMintATV Scraper
 * Extracts direct Videa, Indavideo, and OK.ru streams from jobbmintatv.org / jobbmintatv.pro.
 */

const {
  isTitleMatch,
  checkPageMetadata,
  extractCandidateYears
} = require('./videa');
const { extractIndavideoStreams } = require('./indavideo');
const { extractOkRuStreams, resolveVideaEmbed } = require('./filmezek');

function normalize(str) {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function scrapeJobbMintATV(meta) {
  const streams = [];
  const hu = meta.hungarianTitle || meta.englishTitle;
  if (!hu) return streams;
  console.log('[JobbMintATV] start', { hu, en: meta.englishTitle, season: meta.season, episode: meta.episode });

  const searchTerms = [];
  const addTerm = (t) => {
    const raw = String(t || '').trim().replace(/\s+/g, ' ');
    const normalized = normalize(raw);
    for (const term of [raw, normalized]) {
      if (term && term.length >= 2 && !searchTerms.includes(term)) searchTerms.push(term);
    }
  };
  addTerm(hu);
  const baseHu = hu.split(/[:\-–&]/)[0].trim();
  if (baseHu && baseHu.length >= 3) addTerm(baseHu);

  if (meta.englishTitle && normalize(meta.englishTitle) !== normalize(hu)) {
    addTerm(meta.englishTitle);
    const baseEn = meta.englishTitle.split(/[:\-–&]/)[0].trim();
    if (baseEn && baseEn.length >= 3) addTerm(baseEn);
  }

  const baseDomains = ['https://jobbmintatv.pro', 'https://jobbmintatv.org'];
  const seenUrls = new Set();

  for (const term of searchTerms) {
    for (const baseDom of baseDomains) {
      try {
        const searchUrl = `${baseDom}/ajax.php?keres=${encodeURIComponent(term)}`;
        const res = await fetch(searchUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
          },
          signal: AbortSignal.timeout(4000)
        });
        console.log('[JobbMintATV] search response', { term, baseDom, status: res.status });
        if (!res.ok) continue;

        const buf = await res.arrayBuffer();
        let html = '';
        try {
          html = new TextDecoder('iso-8859-2').decode(buf);
        } catch (e) {
          html = new TextDecoder('utf-8').decode(buf);
        }
        console.log('[JobbMintATV] search body', { term, bytes: buf.byteLength, sample: html.slice(0, 180) });
        if (html.includes('Nincs')) continue;

        // AJAX markup varies: href is not always the first attribute and result titles
        // may be wrapped in spans or other nested elements.
        const links = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map(m => {
          const hrefMatch = m[1].match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
          const title = m[2]
            .replace(/<[^>]*>/g, ' ')
            .replace(/&nbsp;|&#160;/gi, ' ')
            .replace(/&amp;/gi, '&')
            .replace(/&quot;/gi, '"')
            .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
            .replace(/\s+/g, ' ')
            .trim();
          const href = hrefMatch && (hrefMatch[1] || hrefMatch[2] || hrefMatch[3]);
          return href && title ? {
            url: href.startsWith('//') ? 'https:' + href : href,
            title
          } : null;
        }).filter(Boolean);

        console.log('[JobbMintATV] parsed links', { term, count: links.length, sample: links.slice(0, 3) });
        if (links.length === 0) continue;

        const normTarget = normalize(hu);
        const targetSlug = normTarget.replace(/\s+/g, '_');
        const targetYear = meta.year ? parseInt(meta.year, 10) : null;
        const isSeries = Boolean(meta.season && meta.episode);
        const scoredItems = [];

        for (const item of links) {
          if (!isSeries && targetYear) {
            const candYears = extractCandidateYears(item.title, hu);
            if (candYears.length > 0 && !candYears.some(cy => Math.abs(cy - targetYear) <= 1)) {
              continue;
            }
          }

          if (!isTitleMatch(hu, item.title, meta.year, isSeries) && (!meta.englishTitle || !isTitleMatch(meta.englishTitle, item.title, meta.year, isSeries))) {
            continue;
          }

          const normTitle = normalize(item.title);
          let score = 0;
          const urlLower = item.url.toLowerCase();
          if (normTitle === normTarget || urlLower.includes('/' + targetSlug + '/') || urlLower.includes('/' + targetSlug + '_')) {
            score += 100;
          } else if (normTitle.startsWith(normTarget) || normTarget.startsWith(normTitle)) {
            score += 60;
          } else {
            const targetWords = normTarget.split(' ').filter(w => w.length > 2);
            const itemWords = normTitle.split(' ').filter(w => w.length > 2);
            let overlap = 0;
            for (const w of targetWords) {
              if (itemWords.includes(w)) overlap++;
            }
            if (overlap === 0) continue;
            score += (overlap / Math.max(targetWords.length, 1)) * 40;
          }

          if (score >= 40) {
            scoredItems.push({ item, score });
          }
        }

        console.log('[JobbMintATV] scored candidates', { term, count: scoredItems.length, sample: scoredItems.slice(0, 3) });
        if (scoredItems.length === 0) continue;
        scoredItems.sort((a, b) => b.score - a.score);
        const candidates = scoredItems.slice(0, 3).map(x => x.item);

        await Promise.all(candidates.map(async (candidate) => {
          let targetUrl = candidate.url;

          if (meta.season && meta.episode) {
            const s = meta.season;
            const e = meta.episode;
            // AJAX search can return the series landing page as /0_oldal.
            // Episode routes are siblings of that landing page, not children of it.
            const cleanUrl = targetUrl
              .replace(/\/-?\d+_oldal\/?$/i, '')
              .replace(/\/+$/, '');
            targetUrl = `${cleanUrl}/${s}_evad/${e}_resz/`;
          }

          try {
            const pageRes = await fetch(targetUrl, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
              },
              signal: AbortSignal.timeout(5000)
            });
            console.log('[JobbMintATV] episode page response', { targetUrl, status: pageRes.status });
            if (!pageRes.ok) return;

            const pageHtml = await pageRes.text();

            // Verify IMDb ID and release year on candidate page so remakes (e.g. 1960 vs 2016) are never merged
            if (!isSeries) {
              const pageCheck = checkPageMetadata(pageHtml, meta);
              if (!pageCheck.match) return;
            }

            const iframes = [...pageHtml.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)].map(m => m[1]);
            const dataUrls = [...pageHtml.matchAll(/data-url=["']([^"']+)["']/gi)].map(m => m[1]);
            const allEmbeds = [...new Set([...iframes, ...dataUrls])];
            console.log('[JobbMintATV] embeds', { targetUrl, iframes: iframes.length, dataUrls: dataUrls.length, allEmbeds });

            for (const ifr of allEmbeds) {
              let iframeSrc = ifr.startsWith('//') ? 'https:' + ifr : ifr;

              // 1. Videa embed (both v= and f=) -> decode direct MP4s
              if (iframeSrc.includes('videa.hu')) {
                const vStreams = await resolveVideaEmbed(iframeSrc);
                for (const vs of vStreams) {
                  if (vs.duration && vs.duration > 0 && vs.duration < (isSeries ? 480 : 2400)) continue;
                  if (seenUrls.has(vs.url)) continue;
                  seenUrls.add(vs.url);
                  const qualLabel = vs.height >= 1080 ? '1080p FHD' : vs.height >= 720 ? '720p HD' : `${vs.height}p`;
                  streams.push({
                    name: `[HU] JobbMintATV (Videa) ${qualLabel}`,
                    title: `${candidate.title}\n🇭🇺 JobbMintATV (Videa) • ${qualLabel} • Szinkron`,
                    url: vs.url,
                    quality: vs.height >= 1080 ? '1080p' : vs.height >= 720 ? '720p' : '480p',
                    height: vs.height,
                    source: 'jobbmintatv',
                    yearVerified: true
                  });
                }
              }

              // 2. Indavideo embed -> decode direct MP4s
              if (iframeSrc.includes('embed.indavideo.hu/player/video/') || iframeSrc.includes('indavideo.hu/video/')) {
                const ihashMatch = iframeSrc.match(/video\/([a-zA-Z0-9_-]+)/);
                if (ihashMatch) {
                  const ihash = ihashMatch[1];
                  const iData = await extractIndavideoStreams(ihash);
                  if (iData && iData.duration > 0 && iData.duration < (isSeries ? 480 : 2400)) continue;
                  const iStreams = iData?.streams || [];
                  for (const is of iStreams) {
                    if (seenUrls.has(is.url)) continue;
                    seenUrls.add(is.url);
                    const qualLabel = is.height >= 1080 ? '1080p FHD' : is.height >= 720 ? '720p HD' : `${is.height}p`;
                    streams.push({
                      name: `[HU] JobbMintATV (Inda) ${qualLabel}`,
                      title: `${candidate.title}\n🇭🇺 JobbMintATV (Indavideo) • ${qualLabel} • Szinkron`,
                      url: is.url,
                      quality: is.height >= 1080 ? '1080p' : is.height >= 720 ? '720p' : '480p',
                      height: is.height,
                      source: 'jobbmintatv',
                      yearVerified: true
                    });
                  }
                }
              }

              // 3. OK.ru embed -> decode locked single-resolution HLS tracks & MP4 fallback
              if (iframeSrc.includes('ok.ru/videoembed/') || iframeSrc.includes('ok.ru/video/')) {
                const okStreams = await extractOkRuStreams(iframeSrc, 'JobbMintATV', meta);
                console.log('[JobbMintATV] OK.ru resolved', { iframeSrc, count: okStreams.length, qualities: okStreams.map(s => s.quality) });
                for (const os of okStreams) {
                  if (seenUrls.has(os.url)) continue;
                  seenUrls.add(os.url);
                  os.yearVerified = true;

                  // The JobbMintATV episode page is the requested catalog item.
                  // OK.ru's embedded title can carry a different season number
                  // (e.g. 11/6 inside the site's 13/6 page). Keep that discrepancy
                  // visible, but rank the stream against the page title so the
                  // global relevance filter does not discard an otherwise found embed.
                  const embedTitle = String(os.title || '').split(/\r?\n/, 1)[0].trim();
                  const embedEpisode = embedTitle.match(/(\d+)\s*\.?\s*[eé]vad\s*(\d+)\s*\.?\s*r[eé]sz/i);
                  const embedMismatch = embedEpisode && (
                    Number(embedEpisode[1]) !== Number(meta.season) ||
                    Number(embedEpisode[2]) !== Number(meta.episode)
                  );
                  const embedNote = embedMismatch
                    ? `⚠️ Az OK.ru videócíme ${embedEpisode[1]}. évad ${embedEpisode[2]}. rész; a JobbMintATV oldala ${meta.season}. évad ${meta.episode}. rész.`
                    : (embedTitle ? `OK.ru: ${embedTitle}` : 'OK.ru beágyazás');
                  os.title = `${candidate.title}\n🇭🇺 JobbMintATV • OK.ru • ${os.quality || 'HLS'}\n${embedNote}`;
                  streams.push(os);
                }
              }
            }
          } catch (e) {}
        }));

        if (streams.length > 0) break;
      } catch (err) {
        console.warn('[JobbMintATV] search error', { term, baseDom, message: err?.message || String(err) });
        // Continue
      }
    }
    if (streams.length > 0) break;
  }

  return streams;
}

module.exports = {
  scrapeJobbMintATV
};

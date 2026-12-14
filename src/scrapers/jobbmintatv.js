/**
 * JobbMintATV Scraper
 * Extracts direct Videa, Indavideo, and OK.ru streams from jobbmintatv.org / jobbmintatv.pro.
 */

const {
  isTitleMatch,
  checkPageMetadata,
  extractCandidateYears
} = require('./videa');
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

async function scrapeJobbMintATV(meta) {
  const streams = [];
  const hu = meta.hungarianTitle || meta.englishTitle;
  if (!hu) return streams;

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
        if (!res.ok) continue;

        const buf = await res.arrayBuffer();
        let html = '';
        try {
          html = new TextDecoder('iso-8859-2').decode(buf);
        } catch (e) {
          html = new TextDecoder('utf-8').decode(buf);
        }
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
            if (!pageRes.ok) return;

            const pageHtml = await pageRes.text();

            // Verify IMDb ID and release year on candidate page so remakes are never merged.
            const pageCheck = !isSeries ? checkPageMetadata(pageHtml, meta) : null;
            if (!isSeries && !pageCheck.match) return;

            const iframes = [...pageHtml.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)].map(m => m[1]);
            const dataUrls = [...pageHtml.matchAll(/data-url=["']([^"']+)["']/gi)].map(m => m[1]);
            const allEmbeds = [...new Set([...iframes, ...dataUrls])];

            for (const ifr of allEmbeds) {
              let iframeSrc = ifr.startsWith('//') ? 'https:' + ifr : ifr;

              const episodeRouteVerified = isSeries &&
                new RegExp('/' + Number(meta.season) + '_evad/' + Number(meta.episode) + '_resz/?$', 'i').test(new URL(targetUrl).pathname);
              const pageTitleMatched = isTitleMatch(hu, candidate.title, meta.year, isSeries) ||
                (meta.englishTitle && isTitleMatch(meta.englishTitle, candidate.title, meta.year, isSeries));
              const resolverContext = createSourcePageContext({
                sourceId: 'jobbmintatv', url: targetUrl, title: candidate.title, meta,
                pageLoaded: true, titleMatched: Boolean(pageTitleMatched),
                season: meta.season, episode: meta.episode,
                seasonMatched: episodeRouteVerified, episodeMatched: episodeRouteVerified,
                yearMatched: Boolean(pageCheck?.match)
              });
              const resolved = await resolveAnyEmbed(iframeSrc, resolverContext);
              for (const stream of resolved) {
                if (!stream.url || seenUrls.has(stream.url)) continue;
                if (stream.duration && stream.duration > 0 && stream.duration < (isSeries ? 480 : 2400)) continue;
                seenUrls.add(stream.url);
                streams.push(stream);
              }
            }
          } catch (e) {}
        }));

        if (streams.length > 0) break;
      } catch (err) {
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

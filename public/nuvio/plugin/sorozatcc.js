// Nuvio local scraper: resolve StreamRuby HLS URLs on the playback device.
var API_BASE = 'https://tv-git-merge-optimized-magyar-addon-kafcbd.vercel.app';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

function decodeHls(value) {
  return String(value || '')
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003d/gi, '=')
    .trim();
}

function findHlsUrl(html) {
  var patterns = [
    /file\s*:\s*\\?["'](https?:[\\/]+[^"'\s]+\.m3u8[^"'\s]*)/i,
    /["']file["']\s*:\s*["'](https?:[^"'\s]+\.m3u8[^"'\s]*)/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var match = String(html || '').match(patterns[i]);
    if (match && match[1]) {
      var url = decodeHls(match[1]);
      if (/^https?:\/\//i.test(url)) return url;
    }
  }
  return '';
}

function qualityLabel(value) {
  var q = String(value || '').toLowerCase();
  if (q.indexOf('1080') >= 0 || q.indexOf('full hd') >= 0) return '1080p';
  if (q.indexOf('720') >= 0 || q.indexOf('hd') >= 0) return '720p';
  if (q.indexOf('480') >= 0 || q.indexOf('sd') >= 0 || q.indexOf('dvd') >= 0) return '480p';
  return '720p';
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var type = (mediaType === 'series' || mediaType === 'tv' || mediaType === 'show') ? 'series' : 'movie';
    var id = String(tmdbId || '').trim().replace(/\.json$/i, '');
    // Nuvio passes the resolved TMDB ID as a bare numeric string (not tmdb:123).
    // The bridge API expects an explicitly namespaced ID.
    if (/^\d+$/.test(id)) id = 'tmdb:' + id;
    if (type === 'series') {
      if (/^tt\d+:/i.test(id)) id = id.split(':')[0];
      else if (/^(?:tmdb|tvdb):\d+:/i.test(id)) id = id.split(':').slice(0, 2).join(':');
    }
    if (!id) return [];
    var apiUrl = API_BASE + '/api/nuvio/sorozatcc?id=' + encodeURIComponent(id) +
      '&type=' + type +
      (type === 'series' ? '&season=' + encodeURIComponent(season || 1) + '&episode=' + encodeURIComponent(episode || 1) : '');

    var apiResponse = await fetch(apiUrl, {
      method: 'GET',
      headers: { 'Accept': 'application/json', 'User-Agent': UA }
    });
    if (!apiResponse.ok) {
      console.warn('[SorozatCC local] embed lookup HTTP ' + apiResponse.status);
      return [];
    }
    var payload = await apiResponse.json();
    var embeds = Array.isArray(payload && payload.embeds) ? payload.embeds : [];
    if (!embeds.length) return [];

    var streams = [];
    for (var i = 0; i < embeds.length && i < 8; i++) {
      var embed = embeds[i];
      if (!embed || !embed.embedUrl) continue;
      try {
        var page = await fetch(embed.embedUrl, {
          method: 'GET',
          headers: {
            'Referer': 'https://sorozat.cc/',
            'User-Agent': UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
          }
        });
        if (!page.ok) {
          console.warn('[SorozatCC local] embed HTTP ' + page.status);
          continue;
        }
        var html = await page.text();
        var hlsUrl = findHlsUrl(html);
        if (!hlsUrl) {
          console.warn('[SorozatCC local] HLS URL not found in embed page');
          continue;
        }
        var embedUrl = page.url || embed.embedUrl;
        var origin = '';
        try { origin = new URL(embedUrl).origin; } catch (_) {}
        var quality = qualityLabel(embed.quality);
        var title = String(payload.media && payload.media.title || 'Sorozat.cc');
        if (type === 'series') {
          title += ' S' + String(season || 1).padStart(2, '0') + 'E' + String(episode || 1).padStart(2, '0');
        }
        streams.push({
          name: '[HU] Sorozat.cc StreamRuby ' + quality,
          title: title + '\n🇭🇺 Sorozat.cc • ' + quality + ' • Magyar szinkron',
          url: hlsUrl,
          type: 'hls',
          quality: quality,
          language: 'Magyar',
          headers: {
            'Referer': embedUrl,
            'Origin': origin || 'https://streamruby.com',
            'User-Agent': UA
          }
        });
      } catch (error) {
        console.warn('[SorozatCC local] embed resolve failed: ' + String(error && error.message || error));
      }
    }
    return streams;
  } catch (error) {
    console.error('[SorozatCC local] scraper failed: ' + String(error && error.message || error));
    return [];
  }
}

module.exports = { getStreams: getStreams };

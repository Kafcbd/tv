// Nuvio device-side bridge for the Filminvázió server resolver.
var API_BASE = 'https://tv-git-feature-filminvazio-dooplayer-kafcbd.vercel.app';

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var type = (mediaType === 'series' || mediaType === 'tv' || mediaType === 'show') ? 'series' : 'movie';
    var id = String(tmdbId || '').trim().replace(/\\.json$/i, '');
    if (/^\\d+$/.test(id)) id = 'tmdb:' + id;
    if (type === 'series') {
      if (/^(?:tmdb|tvdb):\\d+:\\d+:\\d+$/i.test(id)) {
        var parts = id.split(':');
        season = season || parts[2];
        episode = episode || parts[3];
        id = parts.slice(0, 2).join(':');
      } else if (/^tt\\d+:\\d+:\\d+$/i.test(id)) {
        var imdbParts = id.split(':');
        season = season || imdbParts[1];
        episode = episode || imdbParts[2];
        id = imdbParts[0];
      }
    }
    if (!id) return [];
    var url = API_BASE + '/api/nuvio/filminvazio/streams?id=' + encodeURIComponent(id) +
      '&type=' + type + (type === 'series' ? '&season=' + encodeURIComponent(season || 1) + '&episode=' + encodeURIComponent(episode || 1) : '');
    var response = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!response.ok) {
      console.warn('[Filminvazio] server resolver HTTP ' + response.status);
      return [];
    }
    var payload = await response.json();
    return payload && Array.isArray(payload.streams) ? payload.streams : [];
  } catch (error) {
    console.warn('[Filminvazio] server resolver failed: ' + String(error && error.message || error));
    return [];
  }
}
module.exports = { getStreams: getStreams };

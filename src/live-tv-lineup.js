'use strict';

const { getOnlineStreamChannels } = require('./scrapers/onlinestream');
const { LIVE_CHANNELS } = require('./scrapers/mediaklikk');

const LIVE_TV_LINEUP_PREFIX = 'hu-live-lineup-';
const LIVE_TV_LINEUP_CATALOG_ID = 'hu-live-channel-switcher-test';

function getLiveTvLineupChannels(hostUrl) {
  const onlineChannels = getOnlineStreamChannels('all', '', hostUrl);
  const coveredMtvaKeys = new Set(
    onlineChannels.map(channel => String(channel.mtvaKey || '').trim()).filter(Boolean)
  );
  const mtvaOnlyChannels = LIVE_CHANNELS
    .filter(channel => !coveredMtvaKeys.has(String(channel.channelKey || '').trim()))
    .map(channel => ({
      ...channel,
      poster: channel.poster || '',
      background: channel.background || channel.poster || '',
      logo: channel.logo || ''
    }));

  const seen = new Set();
  return [...onlineChannels, ...mtvaOnlyChannels].filter(channel => {
    const id = String(channel.id || '').trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function getLineupMetaId(channelId) {
  return LIVE_TV_LINEUP_PREFIX + encodeURIComponent(String(channelId || ''));
}

function getLiveTvLineupCatalogItems(hostUrl, query = '', skip = 0) {
  const channels = getLiveTvLineupChannels(hostUrl);
  const normalizedQuery = String(query || '').trim().toLocaleLowerCase('hu-HU');
  const filtered = normalizedQuery
    ? channels.filter(channel =>
        String(channel.name || '').toLocaleLowerCase('hu-HU').includes(normalizedQuery) ||
        String(channel.description || '').toLocaleLowerCase('hu-HU').includes(normalizedQuery)
      )
    : channels;

  return filtered.slice(Math.max(0, Number(skip) || 0), Math.max(0, Number(skip) || 0) + 20)
    .map(channel => {
      const index = channels.findIndex(item => item.id === channel.id);
      const id = getLineupMetaId(channel.id);
      return {
        id,
        type: 'series',
        name: channel.name,
        poster: channel.poster || channel.logo || '',
        background: channel.background || channel.poster || '',
        logo: channel.logo || '',
        description: channel.description || 'Élő magyar televíziócsatorna.',
        releaseInfo: channel.releaseInfo || channel.year || 'ÉLŐ • TV',
        posterShape: 'poster',
        behaviorHints: {
          defaultVideoId: `${id}:1:${index + 1}`,
          isLive: true
        }
      };
    });
}

function buildLiveTvLineupMeta(metaId, hostUrl) {
  if (!String(metaId || '').startsWith(LIVE_TV_LINEUP_PREFIX)) return null;

  let selectedChannelId = String(metaId).slice(LIVE_TV_LINEUP_PREFIX.length);
  try {
    selectedChannelId = decodeURIComponent(selectedChannelId);
  } catch {}

  const channels = getLiveTvLineupChannels(hostUrl);
  const selectedIndex = channels.findIndex(channel => channel.id === selectedChannelId);
  if (selectedIndex < 0) return null;

  const selected = channels[selectedIndex];
  const videos = channels.map((channel, index) => ({
    id: `${metaId}:1:${index + 1}`,
    title: String(channel.name || `Csatorna ${index + 1}`),
    season: 1,
    episode: index + 1,
    overview: String(channel.description || 'Élő magyar televíziócsatorna.'),
    thumbnail: String(channel.logo || channel.poster || '')
  }));

  return {
    meta: {
      id: metaId,
      type: 'series',
      name: String(selected.name || 'Élő TV'),
      poster: selected.poster || selected.logo || '',
      background: selected.background || selected.poster || '',
      description: [
        'ÉLŐ TV • Csatornaváltó kísérleti mód.',
        'A lejátszó Epizódok listájában az összes elérhető csatorna megjelenik.',
        selected.description || ''
      ].filter(Boolean).join('\n\n'),
      releaseInfo: selected.releaseInfo || selected.year || 'ÉLŐ • TV',
      genres: ['Élő TV'],
      videos,
      behaviorHints: {
        defaultVideoId: `${metaId}:1:${selectedIndex + 1}`,
        isLive: true
      }
    }
  };
}

function resolveLiveTvLineupEpisode(videoId, hostUrl) {
  const match = String(videoId || '').match(/^hu-live-lineup-(.+):1:(\d+)$/);
  if (!match) return null;

  let channelId;
  try {
    channelId = decodeURIComponent(match[1]);
  } catch {
    channelId = match[1];
  }

  const episodeNumber = Number(match[2]);
  if (!Number.isInteger(episodeNumber) || episodeNumber < 1) return null;

  const channels = getLiveTvLineupChannels(hostUrl);
  const selectedChannel = channels.find(item => item.id === channelId);
  const channel = channels[episodeNumber - 1];
  if (!selectedChannel || !channel) return null;

  return {
    metaId: LIVE_TV_LINEUP_PREFIX + match[1],
    selectedChannelId: channelId,
    channel,
    episodeNumber
  };
}

module.exports = {
  LIVE_TV_LINEUP_PREFIX,
  LIVE_TV_LINEUP_CATALOG_ID,
  getLiveTvLineupChannels,
  getLiveTvLineupCatalogItems,
  buildLiveTvLineupMeta,
  resolveLiveTvLineupEpisode
};

'use strict';

const assert = require('node:assert/strict');
const {
  LIVE_TV_LINEUP_PREFIX,
  getLiveTvLineupChannels,
  getLiveTvLineupCatalogItems,
  buildLiveTvLineupMeta,
  resolveLiveTvLineupEpisode
} = require('../src/live-tv-lineup');

const host = 'https://example.test';
const channels = getLiveTvLineupChannels(host);
assert.ok(channels.length >= 100, `expected at least 100 live channels, got ${channels.length}`);

const catalog = getLiveTvLineupCatalogItems(host, '', 0);
assert.ok(catalog.length > 0, 'lineup catalog should return channel entries');
assert.equal(catalog[0].type, 'series');
assert.ok(catalog[0].id.startsWith(LIVE_TV_LINEUP_PREFIX));
assert.match(catalog[0].behaviorHints.defaultVideoId, /:1:\\d+$/);

const metaId = catalog[0].id;
const metaResponse = buildLiveTvLineupMeta(metaId, host);
assert.equal(metaResponse.meta.type, 'series');
assert.equal(metaResponse.meta.videos.length, channels.length);
assert.equal(metaResponse.meta.videos[0].id, `${metaId}:1:1`);

const firstEpisode = resolveLiveTvLineupEpisode(`${metaId}:1:1`, host);
assert.equal(firstEpisode.channel.id, channels[0].id);
assert.equal(firstEpisode.episodeNumber, 1);

const lastEpisode = resolveLiveTvLineupEpisode(`${metaId}:1:${channels.length}`, host);
assert.equal(lastEpisode.channel.id, channels[channels.length - 1].id);
assert.equal(resolveLiveTvLineupEpisode(`${metaId}:2:1`, host), null);
assert.equal(resolveLiveTvLineupEpisode('not-a-lineup:1:1', host), null);
assert.equal(resolveLiveTvLineupEpisode('hu-live-lineup-not-a-real-channel:1:1', host), null);

console.log(`Live TV lineup unit checks passed (${channels.length} channels).`);

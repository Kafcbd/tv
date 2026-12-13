'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSourcePageContext } = require('../src/matching/source-page');
const { rankStreams } = require('../src/matching');
const { normalizeCandidate } = require('../src/matching/candidate');
const { mapVideaStreams } = require('../src/scrapers/sorozat_cc');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const files = {
  sorozatcc: read('src/scrapers/sorozat_cc.js'),
  videakid: read('src/scrapers/videakid.js'),
  onianime: read('src/scrapers/onianime.js'),
  mediaklikk: read('src/scrapers/mediaklikk.js'),
  server: read('server.js'),
  addon: read('src/addon.js'),
  manifest: JSON.parse(read('public/nuvio/plugin/manifest.json'))
};
let passed = 0;
function testCase(name, fn) {
  try { fn(); passed++; console.log('OK:', name); }
  catch (error) { console.error('HIBA:', name, error); process.exitCode = 1; }
}

const meta = {
  type: 'series',
  hungarianTitle: 'A hivatal',
  englishTitle: 'The Office',
  season: 2,
  episode: 3,
  episodeTitle: 'Business School'
};
function makeContext(sourceId, title = 'The Office') {
  return createSourcePageContext({
    sourceId,
    url: 'https://source.example/catalog/the-office/season/2',
    title,
    episodeTitle: 'Business School',
    meta,
    pageLoaded: true,
    titleMatched: true,
    season: 2,
    episode: 3,
    seasonMatched: true,
    episodeMatched: true
  });
}

testCase('Sorozat.cc: Livewire sourcePage átmegy a Videa extractoron és a stream mapperen', () => {
  const s = files.sorozatcc;
  assert.match(s, /createSourcePageContext/);
  assert.match(s, /extractVideaStreams\(playerUrl, \{ \.\.\.sourceContext/);
  assert.match(s, /mapVideaStreams\(extracted, meta, actionLanguage, sourceContext\)/);
  assert.match(s, /buildStream\([\s\S]*?resolvedSource, sourceContext\)/);
  assert.match(s, /sourcePage: \{ \.\.\.sourceContext\.sourcePage \}/);
  assert.ok(s.includes('episodeMatched: Boolean(seriesId && episodeId)'));
  const context = makeContext('sorozatcc');
  const [mapped] = mapVideaStreams([{
    url: 'https://videa.hu/static/w1080p/test',
    height: 1080,
    quality: 1080,
    videoTitle: 'Másik sorozat S01E03',
    embed: { provider: 'videa', title: 'Másik sorozat S01E03' }
  }], meta, 'Magyar szinkron', context);
  assert.equal(mapped.sourcePage.url, context.sourcePage.url);
  assert.equal(mapped.sourcePage.title, 'The Office');
  assert.equal(mapped.embed.title, 'Másik sorozat S01E03');
  assert.equal(normalizeCandidate(meta, mapped).sourcePage.episodeTitle, 'Business School');
});

testCase('Videakid: c.title a sourcePage, videoData.videoTitle külön embed', () => {
  const s = files.videakid;
  assert.match(s, /title: catalogTitle/);
  assert.match(s, /url: c\.url/);
  assert.match(s, /embed: \{ provider: 'videa', title: embedTitle \}/);
  assert.match(s, /sourcePage: sourceContext\.sourcePage/);
  assert.doesNotMatch(s, /const candTitle = videoData\.videoTitle \|\| c\.title/);
});

testCase('OniAnime: katalógus- és epizódcím sourcePage, hoster embed title külön', () => {
  const s = files.onianime;
  assert.match(s, /const catalogUrl = String\(anime\.url \|\| anime\.permalink/);
  assert.match(s, /const episodeTitle = String\(/);
  assert.match(s, /title: episodeTitle \? \x60\$\{titleLabel\} — \$\{episodeTitle\}\x60/);
  assert.match(s, /embed: \{ provider: server\.label\.toLowerCase\(\), title: embedTitle \}/);
  assert.match(s, /sourcePage: sourceContext\.sourcePage/);
});

testCase('MédiaKlikk: rawTitle és igazolt epizódadat sourcePage, HLS-hez nincs hamis embed', () => {
  const s = files.mediaklikk;
  assert.match(s, /sourceId: 'mediaklikk'/);
  assert.match(s, /title: rawTitle/);
  assert.match(s, /seasonMatched: !isSeries \|\|/);
  assert.match(s, /episodeMatched: !isSeries \|\|/);
  assert.match(s, /sourcePage: sourcePageContext\.sourcePage/);
  assert.doesNotMatch(s, /\bembed\s*:/);
});

for (const sourceId of ['sorozatcc', 'videakid', 'onianime']) {
  testCase(sourceId + ': eltérő embed cím figyelmeztetés, a bizonyított sourcePage találat megmarad', () => {
    const context = makeContext(sourceId);
    const [stream] = rankStreams(meta, [{
      source: sourceId,
      name: sourceId,
      title: 'The Office S02E03\\nHU stream',
      sourcePage: context.sourcePage,
      embed: { provider: 'embed', title: 'Másik sorozat S01E03' }
    }]);
    assert.ok(stream);
    assert.match(stream.title, /⚠️ Videócím eltér:/);
  });
}

testCase('MédiaKlikk: saját HLS streamnél nincs embed-eltérés figyelmeztetés', () => {
  const context = makeContext('mediaklikk');
  const [stream] = rankStreams(meta, [{
    source: 'mediaklikk',
    name: 'MédiaKlikk',
    title: 'The Office\nMTVA HLS',
    sourcePage: context.sourcePage
  }]);
  assert.ok(stream);
  assert.doesNotMatch(stream.title, /⚠️ Videócím eltér:/);
});

testCase('Filminvázió helyi API: központi rankStreams/formatStreamTitle kimenet', () => {
  const routeStart = files.server.indexOf("app.get('/api/nuvio/filminvazio/streams'");
  const routeEnd = files.server.indexOf("\napp.get('/api/nuvio/videa'", routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart);
  const route = files.server.slice(routeStart, routeEnd);
  assert.match(route, /rankStreams\(requestMeta, Array\.isArray\(rawStreams\) \? rawStreams : \[\]\)/);
  assert.match(route, /return res\.json\(\{ streams \}\)/);
});

testCase('NetMozi: a meglévő scraper vissza van kötve az aktív scraper-listába', () => {
  assert.match(files.addon, /const \{ scrapeNetMozi \} = require\('\.\/scrapers\/netmozi'\)/);
  assert.match(files.addon, /id: 'netmozi', name: 'NetMozi', fn: scrapeNetMozi/);
  assert.match(files.addon, /'netmozi'/);
});

testCase('Helyi plugin manifest: Filminvázió aktív, a visszavont Sorozat.cc plugin nincs visszahozva', () => {
  const ids = files.manifest.scrapers.map(scraper => scraper.id);
  assert.ok(ids.includes('filminvazio-local'));
  assert.ok(!ids.includes('sorozatcc-local'));
});

console.log('\\n5. fázis aggregátor-kontraktus tesztek: ' + passed + '/11 sikeres');

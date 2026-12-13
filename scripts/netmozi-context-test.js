'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildNetMoziSourcePageContext,
  extractNetMoziPageTitle
} = require('../src/scrapers/netmozi');
const { normalizeCandidate } = require('../src/matching/candidate');
const { verifyCandidate } = require('../src/matching/verify');
const { rankStreams } = require('../src/matching');

let passed = 0;
function testCase(name, fn) {
  try { fn(); passed++; console.log('OK:', name); }
  catch (error) { console.error('HIBA:', name, error); process.exitCode = 1; }
}

const meta = {
  type: 'series',
  hungarianTitle: 'Ősi idegenek',
  englishTitle: 'Ancient Aliens',
  season: 13,
  episode: 6,
  episodeTitle: 'Rejtélyes piramisok'
};
const html = [
  '<script type="application/ld+json">{"@type":"TVSeries","name":"Ősi idegenek"}</script>',
  '<h1>Ősi idegenek</h1>',
  '<h2>Rejtélyes piramisok</h2>',
  '<div data-season="13" data-episode="6"></div>'
].join('');

testCase('NetMozi adatlap címének kinyerése a strukturált JSON-LD mezőből', () => {
  assert.equal(extractNetMoziPageTitle(html), 'Ősi idegenek');
});

testCase('Betöltött NetMozi epizódoldal: URL, oldal-cím és igazolt S/E átmegy sourcePage-be', () => {
  const context = buildNetMoziSourcePageContext({
    url: 'https://netmozi.com/sorozatok/42579/osi-idegenek/s13/e6',
    html,
    requestedMeta: meta,
    cleanTitle: meta.hungarianTitle
  });
  assert.equal(context.sourcePage.url, 'https://netmozi.com/sorozatok/42579/osi-idegenek/s13/e6');
  assert.equal(context.sourcePage.title, 'Ősi idegenek');
  assert.equal(context.sourcePage.episodeTitle, 'Rejtélyes piramisok');
  assert.equal(context.sourcePage.season, 13);
  assert.equal(context.sourcePage.episode, 6);
  assert.equal(context.sourcePage.verified, true);
  assert.deepEqual(context.sourcePage.verification, {
    pageLoaded: true, titleMatched: true, seasonMatched: true, episodeMatched: true
  });
});

testCase('Az adatlap attribútumai csak ugyanazon HTML-elemen igazolják az évad/epizód párt', () => {
  const splitAttributes = '<div data-season="13"></div><div data-episode="6"></div>';
  const context = buildNetMoziSourcePageContext({
    url: 'https://netmozi.com/sorozatok/42579/osi-idegenek',
    html: '<h1>Ősi idegenek</h1>' + splitAttributes,
    requestedMeta: meta
  });
  assert.equal(context.sourcePage.season, null);
  assert.equal(context.sourcePage.episode, null);
  assert.equal(context.sourcePage.verified, false);
});

testCase('Eltérő adatlapcím nem kap verified jelölést', () => {
  const context = buildNetMoziSourcePageContext({
    url: 'https://netmozi.com/sorozatok/42579/masik-sorozat/s13/e6',
    html: '<h1>Másik sorozat</h1>',
    requestedMeta: meta
  });
  assert.equal(context.sourcePage.verified, false);
  assert.equal(context.sourcePage.verification.titleMatched, false);
});

testCase('Hibás URL-epizód koordináta nem írható felül a kért epizóddal', () => {
  const context = buildNetMoziSourcePageContext({
    url: 'https://netmozi.com/sorozatok/42579/osi-idegenek/s12/e6',
    html: '<h1>Ősi idegenek</h1>',
    requestedMeta: meta
  });
  assert.equal(context.sourcePage.season, null);
  assert.equal(context.sourcePage.episode, null);
  assert.equal(context.sourcePage.verified, false);
});

testCase('Külön embed cím megmarad, eltérésnél a bizonyított NetMozi oldal figyelmeztetést kap', () => {
  const context = buildNetMoziSourcePageContext({
    url: 'https://netmozi.com/sorozatok/42579/osi-idegenek/s13/e6',
    html,
    requestedMeta: meta,
    cleanTitle: meta.hungarianTitle
  });
  const raw = {
    source: 'netmozi',
    name: 'NetMozi',
    title: 'Ősi idegenek S13E06',
    sourcePage: context.sourcePage,
    embed: { provider: 'ok.ru', title: 'Másik sorozat S01E02', url: 'https://ok.ru/video/123' },
    url: 'https://cdn.example/video.mp4'
  };
  const candidate = normalizeCandidate(meta, raw);
  assert.equal(candidate.sourcePage.title, 'Ősi idegenek');
  assert.equal(candidate.embed.title, 'Másik sorozat S01E02');
  assert.equal(verifyCandidate(candidate, 100).accepted, true);
  const [ranked] = rankStreams(meta, [raw]);
  assert.ok(ranked);
  assert.match(ranked.title, /⚠️ Videócím eltér:/);
  assert.doesNotMatch(ranked.title, /Másik sorozat S01E02/);
});

testCase('NetMozi a közös resolverhez objektumos sourcePage contextet ad át', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/scrapers/netmozi.js'), 'utf8');
  assert.match(source, /resolveAnyEmbed\(targetEmbed, resolverContext\)/);
  assert.match(source, /sourcePage: opts\.sourcePage \|\| null/);
  assert.match(source, /const pageOpts = \{ \.\.\.opts, sourcePage: sourceContext\.sourcePage/);
  assert.match(source, /return \{ \.\.\.res, url: currentUrl \}/);
  assert.doesNotMatch(source, /resolveAnyEmbed\(targetEmbed, 'NetMozi', cleanTitle, opts\.clientIp\)/);
});

console.log('\\nNetMozi kontextus tesztek: ' + passed + '/7 sikeres');
if (passed !== 7) process.exitCode = 1;

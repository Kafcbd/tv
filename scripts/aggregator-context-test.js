'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSourcePageContext } = require('../src/matching/source-page');
const { rankStreams } = require('../src/matching');
let passed = 0;
function testCase(name, fn) { try { fn(); passed++; console.log('OK:', name); } catch (error) { console.error('HIBA:', name, error); process.exitCode = 1; } }
const meta = { type: 'series', hungarianTitle: 'Ősi idegenek', englishTitle: 'Ancient Aliens', season: 13, episode: 6 };
for (const sourceId of ['jobbmintatv', 'filmezek', 'filmvilag2', 'dmdamedia']) {
 testCase(sourceId + ': eltérő embed évad mellett a bizonyított oldal elfogadott és figyelmeztet', () => {
  const context = createSourcePageContext({ sourceId, url: 'https://source.example/s13e06', title: 'Ősi idegenek 13. évad 6. rész', meta, pageLoaded: true, titleMatched: true, season: 13, episode: 6, seasonMatched: true, episodeMatched: true });
  assert.equal(context.sourcePage.verified, true);
  const [stream] = rankStreams(meta, [{ source: sourceId, sourcePage: context.sourcePage, embed: { provider: 'embed', title: 'Ősi idegenek 11. évad 6. rész' }, title: 'old title\nHU stream', name: sourceId }]);
  assert.ok(stream); assert.match(stream.title, /Ősi idegenek 13\. évad 6\. rész/); assert.match(stream.title, /⚠️ Videócím eltér:/);
 });
}
testCase('nincs verified title-bizonyíték nélkül', () => {
 const c = createSourcePageContext({ sourceId: 'filmvilag2', title: 'Másik műsor', meta, pageLoaded: true, titleMatched: false, season: 13, episode: 6, seasonMatched: true, episodeMatched: true });
 assert.equal(c.sourcePage.verified, false);
});
testCase('nincs verified epizód-bizonyíték nélkül', () => {
 const c = createSourcePageContext({ sourceId: 'dmdamedia', title: 'Ősi idegenek', meta, pageLoaded: true, titleMatched: true, season: 13, episode: 6, seasonMatched: false, episodeMatched: true });
 assert.equal(c.sourcePage.verified, false);
});

const scraperSources = {
 jobbmintatv: fs.readFileSync(path.join(__dirname, '../src/scrapers/jobbmintatv.js'), 'utf8'),
 filmezek: fs.readFileSync(path.join(__dirname, '../src/scrapers/filmezek.js'), 'utf8'),
 filmvilag2: fs.readFileSync(path.join(__dirname, '../src/scrapers/filmvilag.js'), 'utf8'),
 dmdamedia: fs.readFileSync(path.join(__dirname, '../src/scrapers/dmdamedia.js'), 'utf8')
};
testCase('JobbMintATV minden iframe-et a közös contextes dispatcherhez ad, kézi figyelmeztetés nélkül', () => {
 assert.match(scraperSources.jobbmintatv, /resolveAnyEmbed\(iframeSrc, resolverContext\)/);
 assert.doesNotMatch(scraperSources.jobbmintatv, /⚠️ Videócím eltér/);
});
testCase('Filmezek Videa és OK.ru útvonala ugyanazt a forrásoldali kontextust kapja', () => {
 assert.match(scraperSources.filmezek, /resolveVideaEmbed\(embed, sourceContext\)/);
 assert.match(scraperSources.filmezek, /extractOkRuStreams\(embed, sourceContext\)/);
});
testCase('Filmvilág2 Videa, Indavideo és OK.ru feloldása megőrzi a cikk kontextusát', () => {
 assert.match(scraperSources.filmvilag2, /resolveVideaEmbed\(iframeSrc, sourceContext\)/);
 assert.match(scraperSources.filmvilag2, /resolveAnyEmbed\(iframeSrc, sourceContext\)/);
 assert.match(scraperSources.filmvilag2, /extractOkRuStreams\(iframeSrc, sourceContext\)/);
});
testCase('DMDAMedia Videa/Byse embed címét nem használja korai elutasításra', () => {
 assert.match(scraperSources.dmdamedia, /sourcePage: \{ \.\.\.sourceContext\.sourcePage \}/);
 assert.match(scraperSources.dmdamedia, /embed: \{ provider: 'byse', title: byseData\.videoTitle/);
 assert.doesNotMatch(scraperSources.dmdamedia, /if \(!titleCheck\.accepted\)/);
});

console.log('\nAggregator context tesztek: ' + passed + '/10 sikeres');

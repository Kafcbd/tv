'use strict';
const assert = require('node:assert/strict');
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
console.log('\nAggregator context tesztek: ' + passed + '/6 sikeres');

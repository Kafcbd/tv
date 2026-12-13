'use strict';
const assert = require('node:assert/strict');
const { normalizeCandidate } = require('../src/matching/candidate');
const { verifyCandidate } = require('../src/matching/verify');
const { rankStreams, processCandidates } = require('../src/matching');
let passed = 0;
function test(name, fn) { try { fn(); console.log('OK:', name); passed++; } catch (e) { console.error('HIBA:', name, e); process.exitCode = 1; } }
const meta = { type: 'series', hungarianTitle: 'Ősi idegenek', englishTitle: 'Ancient Aliens', season: 13, episode: 6 };
const verifiedPage = { url: 'https://source.example/s13e06', title: 'Ősi idegenek 13. évad 6. rész', season: 13, episode: 6, verified: true, verification: { pageLoaded: true, titleMatched: true, seasonMatched: true, episodeMatched: true } };
test('Aggregator: eltérő OK.ru cím mellett elfogadás és rövid figyelmeztetés', () => {
 const [out] = rankStreams(meta, [{ source: 'jobbmintatv', sourcePage: verifiedPage, embed: { provider: 'ok.ru', title: 'Ősi idegenek 11. évad 6. rész' }, title: 'Régi cím\nJobbMintATV • OK.ru • 1080p', name: 'JobbMintATV' }]);
 assert.ok(out); assert.match(out.title, /Ősi idegenek 13\. évad 6\. rész/); assert.match(out.title, /⚠️ Videócím eltér:/);
});
test('Aggregator: technikai video.mp4 embed cím nem okoz figyelmeztetést', () => { const [out] = rankStreams(meta, [{ source: 'jobbmintatv', sourcePage: verifiedPage, embed: { title: 'video.mp4' }, title: 'eredeti' }]); assert.ok(out); assert.doesNotMatch(out.title, /⚠️/); });
test('Aggregator: hiányzó embed cím nem okoz figyelmeztetést', () => { const [out] = rankStreams(meta, [{ source: 'filmvilag2', sourcePage: verifiedPage, embed: {}, title: 'eredeti' }]); assert.ok(out); assert.doesNotMatch(out.title, /⚠️/); });
test('Aggregator: hiányzó forrásoldali bizonyíték elutasítva', () => { const c = normalizeCandidate(meta, { sourcePage: { ...verifiedPage, verified: false }, embed: { title: 'Ősi idegenek 13. évad 6. rész' } }); assert.equal(verifyCandidate(c, 100).accepted, false); });
test('Közvetlen Videa: rossz évad elutasítva', () => { assert.equal(rankStreams(meta, [{ source: 'videa', title: 'Ősi idegenek S11E06' }]).length, 0); });
test('Közvetlen Indavideo: rossz epizód elutasítva', () => { assert.equal(rankStreams(meta, [{ source: 'indavideo', title: 'Ősi idegenek S13E05' }]).length, 0); });
test('Közvetlen hoster: helyes epizód elfogadva', () => { assert.equal(rankStreams(meta, [{ source: 'videa', title: 'Ősi idegenek S13E06' }]).length, 1); });
test('Közvetlen hoster: technikai fájlnév nem okoz hamis figyelmeztetést', () => { const c = normalizeCandidate(meta, { source: 'videa', title: 'video.mp4' }); assert.equal(verifyCandidate(c, 100).warnings.length, 0); });
test('Cache-izoláció: ugyanaz a stream két külön forrásoldali kontextussal külön marad', () => {
 const stream = { source: 'okru', url: 'https://cdn.example/video.m3u8', title: 'video.mp4' };
 const a = normalizeCandidate(meta, { ...stream, sourcePage: verifiedPage });
 const b = normalizeCandidate(meta, { ...stream, sourcePage: { ...verifiedPage, title: 'Másik epizód', season: 12, episode: 1 } });
 assert.notEqual(a.sourcePage.title, b.sourcePage.title); assert.notEqual(a.sourcePage, b.sourcePage); assert.equal(stream.title, 'video.mp4'); assert.equal(a.stream.title, 'video.mp4');
});
test('Régi scraperformátum: adapteren keresztül továbbra is rangsorolható', () => {
 const legacy = { source: 'filmezek', name: 'Filmezek', title: 'The Matrix\n🇭🇺 Videa.hu • 1080p', url: 'https://videa.hu/static/test.mp4', height: 1080 };
 const result = rankStreams({ type: 'movie', englishTitle: 'The Matrix', year: 1999 }, [legacy]);
 assert.equal(result.length, 1); assert.equal(result[0].url, legacy.url); assert.match(result[0].name, /^\[100%\]/);
});
test('A központi processCandidates API működik', () => { const r = processCandidates({ hungarianTitle: 'Mátrix', type: 'movie' }, [{ title: 'Mátrix' }], { minScore: 65 }); assert.equal(r.length, 1); assert.equal(r[0].matchScore, 100); });
test('Cím- és epizódeltérés egy tömör figyelmeztetést ad', () => { const c = normalizeCandidate(meta, { sourcePage: verifiedPage, embed: { title: 'Teljesen más S11E02' } }); const v = verifyCandidate(c, 0); assert.equal(v.warnings.length, 1); assert.match(v.warnings[0], /^⚠️ Videócím eltér:/); });
test('Ellentmondó számszerű forrásoldali epizódadat felülírja a hibás verified jelölést', () => {
 const c = normalizeCandidate(meta, { sourcePage: { ...verifiedPage, season: 11, episode: 6, verification: { pageLoaded: true, titleMatched: true, seasonMatched: true, episodeMatched: true } } });
 assert.equal(verifyCandidate(c, 100).accepted, false);
});
test('A belső sourcePage és embed kontextus nem szivárog a Nuvio streamobjektumba', () => {
 const [out] = rankStreams(meta, [{ source: 'jobbmintatv', sourcePage: verifiedPage, embed: { title: 'video.mp4' }, title: 'old title' }]);
 assert.ok(out); assert.equal(Object.prototype.hasOwnProperty.call(out, 'sourcePage'), false); assert.equal(Object.prototype.hasOwnProperty.call(out, 'embed'), false);
});
console.log('\nArchitektúra tesztek: ' + passed + '/14 sikeres');

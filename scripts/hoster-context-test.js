'use strict';
const assert = require('node:assert/strict');
const { normalizeResolverContext, attachResolverContext, extractOkRu } = require('../src/utils/hosters');
const { extractOkRuStreams: extractFilmezekOkRu } = require('../src/scrapers/filmezek');

let passed = 0;
async function test(name, fn) {
  try { await fn(); console.log('OK:', name); passed++; }
  catch (error) { console.error('HIBA:', name, error); process.exitCode = 1; }
}
const sourcePageA = { url: 'https://jobbmintatv.pro/online/ancient-aliens/13_evad/6_resz/', title: 'Ősi idegenek 13. évad 6. rész', season: 13, episode: 6, verified: true, verification: { pageLoaded: true, titleMatched: true, seasonMatched: true, episodeMatched: true } };
const sourcePageB = { ...sourcePageA, title: 'Másik forrásoldali cím 2. évad 1. rész', season: 2, episode: 1 };
const metadata = { movie: { title: 'Ősi idegenek 11. évad 6. rész', duration: 3600 }, videos: [{ name: 'full', url: 'https://cdn.ok.ru/video.mp4' }] };
const html = '<div data-options="' + JSON.stringify({ flashvars: { metadata: JSON.stringify(metadata) } }).replace(/"/g, '&quot;') + '"></div>';
const originalFetch = global.fetch;
function installMockFetch() {
  global.fetch = async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
}
async function main() {
  test('Új resolver context normalizálása megőrzi a négy mezőt', () => {
    const context = normalizeResolverContext({ sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 }, clientIp: '192.0.2.1' });
    assert.equal(context.sourceId, 'jobbmintatv'); assert.equal(context.sourcePage.title, sourcePageA.title);
    assert.equal(context.requestedMeta.episode, 6); assert.equal(context.clientIp, '192.0.2.1');
  });
  test('Régi sourceLabel/customTitle/clientIp hívás kompatibilis', () => {
    const context = normalizeResolverContext('Filmezek', 'Régi egyedi cím', '192.0.2.2');
    assert.equal(context.sourceId, 'Filmezek'); assert.equal(context.displayTitle, 'Régi egyedi cím'); assert.equal(context.clientIp, '192.0.2.2');
  });
  test('Resolver context alkalmazása nem módosítja az eredeti streamet', () => {
    const original = { title: 'Embed title', videoTitle: 'Embed title', url: 'https://cdn.example/v.mp4' };
    const [resolved] = attachResolverContext([original], { sourcePage: sourcePageA }, 'videa');
    assert.equal(resolved.sourcePage.title, sourcePageA.title); assert.equal(resolved.embed.title, 'Embed title');
    assert.equal(original.sourcePage, undefined); assert.equal(original.title, 'Embed title');
  });
  test('Hosters OK.ru és Filmezek OK.ru ugyanazt a közös streamkinyerőt használja', async () => {
    installMockFetch();
    const context = { sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 } };
    const a = await extractOkRu('https://ok.ru/video/123', context);
    const b = await extractFilmezekOkRu('https://ok.ru/video/123', context);
    assert.equal(a.length, 1); assert.equal(b.length, 1);
    assert.equal(a[0].url, b[0].url); assert.equal(a[0].height, b[0].height);
    assert.equal(a[0].embed.title, metadata.movie.title); assert.equal(b[0].embed.title, metadata.movie.title);
    assert.equal(a[0].sourcePage.title, sourcePageA.title); assert.equal(b[0].sourcePage.title, sourcePageA.title);
  });
  test('OK.ru embed cím nem írja felül a sourcePage címet', async () => {
    installMockFetch();
    const [stream] = await extractFilmezekOkRu('https://ok.ru/video/123', { sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 } });
    assert.match(stream.title, /^Ősi idegenek 13\. évad 6\. rész/);
    assert.equal(stream.embed.title, 'Ősi idegenek 11. évad 6. rész');
  });
  test('Cache/context izoláció: azonos embed két hívásnál külön sourcePage-et kap', async () => {
    installMockFetch();
    const a = await extractOkRu('https://ok.ru/video/123', { sourceId: 'source-a', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 } });
    const b = await extractOkRu('https://ok.ru/video/123', { sourceId: 'source-b', sourcePage: sourcePageB, requestedMeta: { type: 'series', season: 2, episode: 1 } });
    assert.equal(a[0].sourcePage.title, sourcePageA.title); assert.equal(b[0].sourcePage.title, sourcePageB.title);
    assert.equal(a[0].embed.title, b[0].embed.title);
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  console.log('\nHoster context tesztek: ' + passed + '/6 sikeres');
  global.fetch = originalFetch;
  if (passed !== 6) process.exitCode = 1;
}
main().catch(error => { global.fetch = originalFetch; console.error(error); process.exitCode = 1; });

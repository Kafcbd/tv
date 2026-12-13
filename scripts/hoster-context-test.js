'use strict';
const assert = require('node:assert/strict');
const { normalizeResolverContext, attachResolverContext, extractOkRu } = require('../src/utils/hosters');
const { extractOkRuStreams: extractFilmezekOkRu } = require('../src/scrapers/filmezek');
const { parseVideaXmlToStreams } = require('../src/utils/videa_indavideo');
const { resolveAnyEmbed } = require('../src/utils/hosters');
const { withVideaResolverContext } = require('../src/scrapers/videa');
const { withIndavideoResolverContext } = require('../src/scrapers/indavideo');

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
  await test('Új resolver context normalizálása megőrzi a négy mezőt', () => {
    const context = normalizeResolverContext({ sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 }, clientIp: '192.0.2.1' });
    assert.equal(context.sourceId, 'jobbmintatv'); assert.equal(context.sourcePage.title, sourcePageA.title);
    assert.equal(context.requestedMeta.episode, 6); assert.equal(context.clientIp, '192.0.2.1');
  });
  await test('Régi sourceLabel/customTitle/clientIp hívás kompatibilis', () => {
    const context = normalizeResolverContext('Filmezek', 'Régi egyedi cím', '192.0.2.2');
    assert.equal(context.sourceId, 'Filmezek'); assert.equal(context.displayTitle, 'Régi egyedi cím'); assert.equal(context.clientIp, '192.0.2.2');
  });
  await test('Resolver context alkalmazása nem módosítja az eredeti streamet', () => {
    const original = { title: 'Embed title', videoTitle: 'Embed title', url: 'https://cdn.example/v.mp4' };
    const [resolved] = attachResolverContext([original], { sourcePage: sourcePageA }, 'videa');
    assert.equal(resolved.sourcePage.title, sourcePageA.title); assert.equal(resolved.embed.title, 'Embed title');
    assert.equal(original.sourcePage, undefined); assert.equal(original.title, 'Embed title');
  });
  await test('Hosters OK.ru és Filmezek OK.ru ugyanazt a közös streamkinyerőt használja', async () => {
    installMockFetch();
    const context = { sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 } };
    const a = await extractOkRu('https://ok.ru/video/123', context);
    const b = await extractFilmezekOkRu('https://ok.ru/video/123', context);
    assert.equal(a.length, 1); assert.equal(b.length, 1);
    assert.equal(a[0].url, b[0].url); assert.equal(a[0].height, b[0].height);
    assert.equal(a[0].embed.title, metadata.movie.title); assert.equal(b[0].embed.title, metadata.movie.title);
    assert.equal(a[0].sourcePage.title, sourcePageA.title); assert.equal(b[0].sourcePage.title, sourcePageA.title);
  });
  await test('OK.ru embed cím nem írja felül a sourcePage címet', async () => {
    installMockFetch();
    const [stream] = await extractFilmezekOkRu('https://ok.ru/video/123', { sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 } });
    assert.match(stream.title, /^Ősi idegenek 13\. évad 6\. rész/);
    assert.equal(stream.embed.title, 'Ősi idegenek 11. évad 6. rész');
  });
  await test('Cache/context izoláció: azonos embed két hívásnál külön sourcePage-et kap', async () => {
    installMockFetch();
    const a = await extractOkRu('https://ok.ru/video/123', { sourceId: 'source-a', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 } });
    const b = await extractOkRu('https://ok.ru/video/123', { sourceId: 'source-b', sourcePage: sourcePageB, requestedMeta: { type: 'series', season: 2, episode: 1 } });
    assert.equal(a[0].sourcePage.title, sourcePageA.title); assert.equal(b[0].sourcePage.title, sourcePageB.title);
    assert.equal(a[0].embed.title, b[0].embed.title);
  });

  await test('Videa XML mapper külön őrzi a sourcePage és embed.title értéket', () => {
    const xml = '<?xml version="1.0"?><video><title><![CDATA[Embed Videa cím]]></title><duration>3600</duration><video_source name="1080" height="1080">https://cdn.videa.hu/video.mp4</video_source></video>';
    const [stream] = parseVideaXmlToStreams(xml, 'jobbmintatv', '', { sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 }, clientIp: '192.0.2.3' }).streams;
    assert.equal(stream.sourcePage.title, sourcePageA.title); assert.equal(stream.embed.title, 'Embed Videa cím');
    assert.match(stream.title, /^🎬 Ősi idegenek 13\. évad 6\. rész/);
  });
  await test('Indavideo resolver context átadása és IP fejléce, cache-en kívüli sourcePage', async () => {
    let capturedHeaders = null;
    global.fetch = async (_url, options) => {
      capturedHeaders = options.headers;
      return new Response('json(' + JSON.stringify({ data: { title: 'Embed Indavideo cím', length: '3600', video_files: ['https://cdn.inda.hu/video.720.mp4'] } }) + ')', { status: 200 });
    };
    const [stream] = await resolveAnyEmbed('https://embed.indavideo.hu/player/video/0123456789', { sourceId: 'jobbmintatv', sourcePage: sourcePageA, requestedMeta: { type: 'series', season: 13, episode: 6 }, clientIp: '192.0.2.4' });
    assert.equal(stream.sourcePage.title, sourcePageA.title); assert.equal(stream.embed.title, 'Embed Indavideo cím');
    assert.equal(capturedHeaders['X-Forwarded-For'], '192.0.2.4');
  });
  await test('Régi resolveAnyEmbed OK.ru hívása a dispatcheren át is megőrzi a régi alakot', async () => {
    installMockFetch();
    const [stream] = await resolveAnyEmbed('https://ok.ru/video/123', 'Filmezek', 'Régi dispatcher cím');
    assert.match(stream.title, /^Régi dispatcher cím/); assert.equal(stream.embed, undefined); assert.equal(stream.sourcePage, undefined);
  });
  await test('Régi OK.ru sourceLabel/customTitle hívás nem kap új embed mezőt', async () => {
    installMockFetch();
    const [stream] = await extractOkRu('https://ok.ru/video/123', 'Filmezek', 'Régi OK.ru cím');
    assert.match(stream.title, /^Régi OK.ru cím/); assert.equal(stream.embed, undefined); assert.equal(stream.sourcePage, undefined);
  });
  await test('Indavideo régi customTitle hívása változatlanul működik', async () => {
    global.fetch = async () => new Response('json(' + JSON.stringify({ data: { title: 'Inda embed title', length: '3600', video_files: ['https://cdn.inda.hu/video.720.mp4'] } }) + ')', { status: 200 });
    const [stream] = await resolveAnyEmbed('https://embed.indavideo.hu/player/video/0123456789', 'JobbMintATV', 'Régi egyedi cím', '192.0.2.5');
    assert.match(stream.title, /^🎬 Régi egyedi cím/); assert.equal(stream.videoTitle, 'Inda embed title'); assert.equal(stream.embed, undefined);
  });
  await test('Videa cache kizárólag nyers adatot tárol, két kontextus külön marad', () => {
    const raw = { videoTitle: 'Videa embed title', sources: [{ url: 'https://cdn.videa.hu/a.mp4', videoTitle: 'Videa embed title' }] };
    const a = withVideaResolverContext(raw, { sourceId: 'source-a', sourcePage: sourcePageA }, 'vcode-a');
    const b = withVideaResolverContext(raw, { sourceId: 'source-b', sourcePage: sourcePageB }, 'vcode-a');
    assert.equal(a.sources[0].sourcePage.title, sourcePageA.title); assert.equal(b.sources[0].sourcePage.title, sourcePageB.title);
    assert.equal(a.sources[0].embed.title, b.sources[0].embed.title);
    assert.equal(raw.sources[0].sourcePage, undefined); assert.equal(raw.sources[0].embed, undefined);
  });
  await test('Indavideo cache kizárólag nyers adatot tárol, két kontextus külön marad', () => {
    const raw = { title: 'Inda embed title', videoTitle: 'Inda embed title', streams: [{ url: 'https://cdn.inda.hu/a.mp4', title: 'Inda embed title' }] };
    const a = withIndavideoResolverContext(raw, { sourceId: 'source-a', sourcePage: sourcePageA }, 'hash-a');
    const b = withIndavideoResolverContext(raw, { sourceId: 'source-b', sourcePage: sourcePageB }, 'hash-a');
    assert.equal(a.streams[0].sourcePage.title, sourcePageA.title); assert.equal(b.streams[0].sourcePage.title, sourcePageB.title);
    assert.equal(a.streams[0].embed.title, b.streams[0].embed.title);
    assert.equal(raw.streams[0].sourcePage, undefined); assert.equal(raw.streams[0].embed, undefined);
  });
  console.log('\nHoster context tesztek: ' + passed + '/13 sikeres');
  global.fetch = originalFetch;
  if (passed !== 13) process.exitCode = 1;
}
main().catch(error => { global.fetch = originalFetch; console.error(error); process.exitCode = 1; });

'use strict';

// Exercise the exact Vercel function entrypoint, not only server.js in isolation.
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.VERCEL = '1';
process.env.VERCEL_ENV = 'preview';
process.env.VERCEL_URL = 'tv-git-merge-optimized-magyar-addon-kafcbd.vercel.app';

async function main() {
  // Loading api/index.js also loads server.js, src/addon.js and their eager
  // dependency graph. Any missing module or top-level initialization error
  // fails this test before the HTTP checks begin.
  const app = require('../api/index');
  assert.equal(typeof app, 'function', 'Vercel entrypoint must export an Express app');

  // Explicit contracts for the modules involved in the shared NetMozi/OK.ru
  // and matching path. Destructuring an absent export otherwise fails silently.
  const netmozi = require('../src/scrapers/netmozi');
  const filmezek = require('../src/scrapers/filmezek');
  const okru = require('../src/utils/okru');
  const hosters = require('../src/utils/hosters');
  const sourcePage = require('../src/matching/source-page');
  const score = require('../src/matching/score');
  const matching = require('../src/matching');

  for (const [label, value] of [
    ['netmozi.scrapeNetMozi', netmozi.scrapeNetMozi],
    ['netmozi.buildNetMoziSourcePageContext', netmozi.buildNetMoziSourcePageContext],
    ['filmezek.extractOkRuStreams', filmezek.extractOkRuStreams],
    ['okru.extractOkRuStreams', okru.extractOkRuStreams],
    ['hosters.resolveAnyEmbed', hosters.resolveAnyEmbed],
    ['sourcePage.createSourcePageContext', sourcePage.createSourcePageContext],
    ['score.compareTitles', score.compareTitles],
    ['matching.rankStreams', matching.rankStreams]
  ]) {
    assert.equal(typeof value, 'function', label + ' export must exist');
  }

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  try {
    const address = server.address();
    const base = 'http://127.0.0.1:' + address.port;
    const host = { headers: { host: process.env.VERCEL_URL } };

    const home = await fetch(base + '/', host);
    assert.equal(home.status, 200, 'GET / must return HTTP 200');
    assert.match(home.headers.get('content-type') || '', /text\/html/i);
    const html = await home.text();
    assert.match(html, /<!doctype html|<html[\s>]/i, 'GET / must return the configurator HTML');

    const health = await fetch(base + '/api/health', host);
    assert.equal(health.status, 200, 'GET /api/health must return HTTP 200');
    const payload = await health.json();
    assert.equal(payload.status, 'ok');
    assert.equal(payload.version, require('../package.json').version);

    function assertStreamManifest(manifest, label) {
      assert.equal(typeof manifest, 'object', label + ' must return a JSON manifest');
      assert.ok(Array.isArray(manifest.resources), label + ' resources must be an array');
      assert.ok(manifest.resources.includes('stream'), label + ' must declare stream as a protocol resource');
      assert.ok(Array.isArray(manifest.types), label + ' types must be an array');
      assert.ok(manifest.types.includes('movie'), label + ' must support movie');
      assert.ok(manifest.types.includes('series'), label + ' must support series');
      assert.ok(Array.isArray(manifest.idPrefixes), label + ' idPrefixes must be an array');
      assert.ok(manifest.idPrefixes.includes('tt'), label + ' must support IMDb tt IDs');
    }

    const defaultManifestResponse = await fetch(base + '/manifest.json', host);
    assert.equal(defaultManifestResponse.status, 200, 'GET /manifest.json must return HTTP 200');
    const defaultManifest = await defaultManifestResponse.json();
    assertStreamManifest(defaultManifest, 'Default manifest');

    // Match the configurator's base64url path generation in public/index.html.
    const configSlug = Buffer.from(JSON.stringify({ sources: ['videa'] }), 'utf8').toString('base64url');
    const configuredManifestResponse = await fetch(base + '/' + configSlug + '/manifest.json', host);
    assert.equal(configuredManifestResponse.status, 200, 'GET /:config/manifest.json must return HTTP 200');
    const configuredManifest = await configuredManifestResponse.json();
    assertStreamManifest(configuredManifest, 'Configured manifest');

    console.log('OK: Vercel api/index.js -> server.js -> src/addon.js module load');
    console.log('OK: NetMozi / OK.ru / hoster / matching export contracts');
    console.log('OK: GET / -> HTTP ' + home.status);
    console.log('OK: GET /api/health -> HTTP ' + health.status);
    console.log('OK: GET /manifest.json -> stream + movie/series + tt');
    console.log('OK: GET /:config/manifest.json -> stream + movie/series + tt');
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

main().catch(error => {
  console.error('Vercel server smoke test failed:', error);
  process.exitCode = 1;
});

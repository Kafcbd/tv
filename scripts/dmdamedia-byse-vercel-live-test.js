'use strict';
const assert = require('node:assert/strict');

async function run() {
  const base = process.env.FILMTAR_TEST_BASE_URL ||
    'https://tv-git-merge-optimized-magyar-addon-kafcbd.vercel.app';
  const url = new URL('/api/provider-test', base);
  url.searchParams.set('provider', 'dmdamedia');
  url.searchParams.set('id', 'tt0773262');
  url.searchParams.set('type', 'series');
  url.searchParams.set('season', '1');
  url.searchParams.set('episode', '1');
  url.searchParams.set('debug', '1');

  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  const result = await response.json();
  console.log(JSON.stringify({
    httpStatus: response.status,
    ok: result.ok,
    title: result.diagnosticMeta?.hungarianTitle,
    englishTitle: result.diagnosticMeta?.englishTitle,
    episode: result.diagnosticMeta ? result.diagnosticMeta.season + 'x' + result.diagnosticMeta.episode : null,
    streamCount: result.count,
    streams: (result.streams || []).map(stream => ({
      name: stream.name, quality: stream.quality, height: stream.height,
      hasUrl: Boolean(stream.url), source: stream.source
    })),
    diagnostics: (result.diagnostics || []).map(item => ({
      event: item.event, status: item.status, step: item.step,
      reason: item.reason, error: item.error, sourceCount: item.sourceCount
    }))
  }, null, 2));

  assert.equal(response.status, 200, 'Vercel provider-test endpoint must return HTTP 200');
  assert.equal(result.ok, true, 'DMDAMedia provider test must complete');
  assert.ok(result.count > 0, 'Dexter S01E01 must return at least one DMDAMedia stream');
  assert.ok((result.streams || []).some(stream =>
    stream.source === 'dmdamedia' && (String(stream.url || '').startsWith('http://') || String(stream.url || '').startsWith('https://'))
  ), 'Dexter must return a playable HTTP(S) DMDAMedia stream');
}
run().catch(error => {
  console.error('[Dexter Vercel live test failed]', error?.stack || error);
  process.exitCode = 1;
});

'use strict';
// Live regression target: The 100 S03E04 / Byse code 9ehec1ki6aed.

const assert = require('node:assert/strict');
const { extractByseStreams } = require('../src/scrapers/dmdamedia');

async function run() {
  const diagnostics = [];
  const result = await extractByseStreams(
    'https://bysefujedu.com/e/9ehec1ki6aed',
    diagnostics,
    'https://dmdamedia.hu/a_visszaterok_the100/3.evad/4.resz'
  );

  const steps = diagnostics
    .filter(item => item.event === 'byse_http_response')
    .map(item => ({ step: item.step, status: item.status, ok: item.ok, responseBody: item.responseBody }));
  console.log(JSON.stringify({
    title: result?.videoTitle || null,
    blocked: result?.nativePlaybackBlocked || false,
    reason: result?.reason || null,
    reasonDetail: result?.reasonDetail || null,
    sourceCount: result?.sources?.length || 0,
    qualities: (result?.sources || []).map(source => source.quality || source.height || null),
    audioTracks: (result?.tracks || []).map(track => ({
      language: track.language || track.lang || null,
      label: track.label || track.name || null
    })),
    steps,
    events: diagnostics.filter(item => /fingerprint|attest|pow|verify|playback|decrypt/.test(item.event))
      .map(item => ({ event: item.event, confidence: item.confidence, status: item.status, reason: item.reason, error: item.error }))
  }, null, 2));

  assert.equal(result?.nativePlaybackBlocked, undefined, 'Byse native playback must not be blocked');
  assert.ok(Array.isArray(result?.sources) && result.sources.length > 0, 'Byse must return at least one decrypted media source');
  for (const event of [
    'byse_attestation_complete',
    'byse_pow_solved',
    'byse_verify_ok',
    'byse_playback_ok',
    'byse_decrypt_ok'
  ]) {
    assert.ok(diagnostics.some(item => item.event === event), event + ' must complete');
  }
}

run().catch(error => {
  console.error('[Byse live diagnostic failed]', error?.stack || error);
  process.exitCode = 1;
});

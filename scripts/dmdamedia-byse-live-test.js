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
    .map(item => ({ step: item.step, status: item.status, ok: item.ok }));
  console.log(JSON.stringify({
    title: result?.videoTitle || null,
    blocked: result?.nativePlaybackBlocked || false,
    reason: result?.reason || null,
    sourceCount: result?.sources?.length || 0,
    qualities: (result?.sources || []).map(source => source.quality || source.height || null),
    audioTracks: (result?.tracks || []).map(track => ({
      language: track.language || track.lang || null,
      label: track.label || track.name || null
    })),
    steps,
    events: diagnostics.filter(item => /fingerprint|attest|pow|verify|playback|decrypt/.test(item.event))
      .map(item => ({ event: item.event, confidence: item.confidence, status: item.status, reason: item.reason }))
  }, null, 2));

  assert.equal(result?.nativePlaybackBlocked, undefined, 'Byse native playback must not be blocked');
  assert.ok(Array.isArray(result?.sources) && result.sources.length > 0, 'Byse must return at least one decrypted media source');
  assert.ok(diagnostics.some(item => item.event === 'byse_attestation_complete'), 'P-256 attestation must complete');
  assert.ok(diagnostics.some(item => item.event === 'byse_decrypt_ok'), 'AES-GCM playback payload must decrypt');
}

run().catch(error => {
  console.error('[Byse live diagnostic failed]', error?.stack || error);
  process.exitCode = 1;
});

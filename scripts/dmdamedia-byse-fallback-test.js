'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { webcrypto } = crypto;
const { extractByseStreams, isByseHosterUrl } = require('../src/scrapers/dmdamedia');

function encryptPlayback(payload, key) {
  const iv = Buffer.alloc(12, 7);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return {
    version: 1,
    key_parts: [key.toString('base64url')],
    iv: iv.toString('base64url'),
    payload: Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64url')
  };
}

async function run() {
  assert.equal(isByseHosterUrl('https://bysefujedu.com/e/9ehec1ki6aed'), true);
  assert.equal(isByseHosterUrl('https://example.com/e/9ehec1ki6aed'), false);

  const key = Buffer.alloc(32, 3);
  const playback = encryptPlayback({
    sources: [{
      url: 'https://cdn.example.test/video/master.m3u8',
      mime_type: 'application/vnd.apple.mpegurl',
      quality: '1080p',
      height: 1080,
      headers: { Referer: 'https://bysefujedu.com/' }
    }],
    tracks: [
      { language: 'hu', label: 'Magyar', url: 'https://cdn.example.test/audio/hu.m3u8' },
      { language: 'en', label: 'English', url: 'https://cdn.example.test/audio/en.m3u8' }
    ]
  }, key);

  const originalFetch = global.fetch;
  const originalDisableTls = globalThis.__byseDisableTlsTransport;
  globalThis.__byseDisableTlsTransport = true;
  const calls = [];
  let captchaAttempts = 0;
  const response = (status, payload, setCookies = []) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { getSetCookie: () => setCookies },
    text: async () => JSON.stringify(payload)
  });
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET', headers: options.headers || {}, body: options.body, credentials: options.credentials });
    if (String(url).endsWith('/api/videos/access/challenge')) return response(200, {
      challenge_id: 'challenge-123', nonce: 'nonce-456'
    }, ['byse_session=session-123; Path=/; HttpOnly']);
    if (String(url).endsWith('/api/videos/access/attest')) return response(200, {
      viewer_id: 'viewer-test', device_id: 'device-test', token: 'access-token',
      confidence: 'medium', expires_at: Date.now() + 600000
    });
    if (String(url).endsWith('/embed/details')) return response(200, {
      code: 'testcode', title: 'Visszatérők S03E04 - test', duration_seconds: 2400
    });
    if (String(url).endsWith('/embed/settings')) return response(200, { captcha_required: true });
    if (String(url).endsWith('/embed/captcha')) {
      captchaAttempts += 1;
      if (captchaAttempts === 1) return response(400, { error: 'invalid request body' });
      return response(200, {
        pow_nonce: 'test-nonce', pow_difficulty: 0, pow_token: 'pow-token', expires_in: 60
      });
    }
    if (String(url).endsWith('/embed/captcha/verify')) {
      const verifyBody = JSON.parse(options.body);
      assert.deepEqual(Object.keys(verifyBody).sort(), ['pow_token', 'solution']);
      return response(200, { token: 'verified-captcha-token' });
    }
    if (String(url).endsWith('/embed/playback')) return response(200, { playback });
    throw new Error('Unexpected Byse request: ' + url);
  };

  try {
    const diagnostics = [];
    const parentPage = 'https://dmdamedia.hu/a_visszaterok_the100/3.evad/4.resz';
    const result = await extractByseStreams('https://bysefujedu.com/e/testcode', diagnostics, parentPage, '203.0.113.42');
    assert.equal(result.nativePlaybackBlocked, undefined);
    assert.equal(result.videoTitle, 'Visszatérők S03E04 - test');
    assert.equal(result.sources.length, 1);
    assert.equal(result.sources[0].url, 'https://cdn.example.test/video/master.m3u8');
    assert.equal(result.sources[0].type, 'm3u8');
    assert.equal(result.sources[0].height, 1080);
    assert.equal(result.sources[0].behaviorHints.proxyHeaders.Referer, 'https://bysefujedu.com/e/testcode');
    assert.equal(result.tracks.length, 1);
    assert.equal(result.tracks[0].language, 'hu');
    assert.equal(calls.length, 8);
    const captchaCalls = calls.filter(item => item.url.endsWith('/embed/captcha'));
    assert.equal(captchaCalls.length, 2);
    assert.equal(captchaCalls[0].body, '{}');
    const captchaBody = JSON.parse(captchaCalls[1].body);
    assert.equal(captchaBody.fingerprint.token, 'access-token');
    assert.equal(captchaBody.fingerprint.viewerId, 'viewer-test');
    assert.equal(calls.some(item => item.url.endsWith('/api/videos/access/challenge')), true);
    assert.equal(calls.find(item => item.url.endsWith('/api/videos/access/challenge')).body, undefined);
    const verifyBody = JSON.parse(calls.find(item => item.url.endsWith('/embed/captcha/verify')).body);
    assert.equal(verifyBody.pow_token, 'pow-token');
    assert.equal(verifyBody.solution, '0');
    const playbackCalls = calls.filter(item => item.url.endsWith('/embed/playback'));
    assert.equal(playbackCalls.length, 1);
    const playbackBody = JSON.parse(playbackCalls[0].body);
    assert.equal(playbackBody.fingerprint.token, 'access-token');
    assert.equal(playbackBody.fingerprint.viewer_id, 'viewer-test');
    assert.equal(playbackBody.fingerprint.device_id, 'device-test');
    assert.equal(playbackBody.fingerprint.confidence, 'medium');
    assert.equal('expiresAt' in playbackBody.fingerprint, false);
    const attestCall = calls.find(item => item.url.endsWith('/api/videos/access/attest'));
    const attestBody = JSON.parse(attestCall.body);
    assert.equal(attestCall.headers.Cookie, 'byse_session=session-123');
    assert.equal(attestBody.challenge_id, 'challenge-123');
    assert.equal(attestBody.nonce, 'nonce-456');
    assert.equal(attestBody.public_key.crv, 'P-256');
    assert.equal(attestBody.public_key.kty, 'EC');
    assert.equal(attestBody.client.platform, 'Android');
    assert.equal(attestBody.client.pointer_type, 'touch');
    assert.ok(attestBody.client.brand_full_versions.length >= 2);
    assert.equal(typeof attestBody.signature, 'string');
    assert.equal(attestBody.attributes.entropy, 'high');
    assert.deepEqual(attestBody.storage, {});
    assert.equal(attestBody.viewer_id, '');
    assert.equal(attestBody.device_id, '');
    assert.match(attestCall.headers.Cookie, /byse_session=session-123/);
    assert.doesNotMatch(attestCall.headers.Cookie, /byse_viewer_id=/);
    const publicKey = await webcrypto.subtle.importKey(
      'jwk', attestBody.public_key, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']
    );
    const signatureBytes = Buffer.from(attestBody.signature, 'base64url');
    const signatureValid = await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, publicKey, signatureBytes, Buffer.from('nonce-456')
    );
    assert.equal(signatureValid, true, 'attestation signature must verify against the challenge nonce');
    assert.ok(calls.every(item => item.credentials === 'include'));
    assert.ok(calls.every(item => item.headers['X-Forwarded-For'] === '203.0.113.42'));
    assert.ok(calls.every(item => item.headers['X-Real-IP'] === '203.0.113.42'));
    assert.ok(calls.every(item => item.headers['Client-IP'] === '203.0.113.42'));
    assert.equal(calls.find(item => item.url.endsWith('/embed/captcha/verify')).headers['Content-Type'], 'application/json');
    assert.equal(calls.find(item => item.url.endsWith('/embed/playback')).headers['X-Captcha-Token'], 'verified-captcha-token');
    assert.ok(diagnostics.some(item => item.event === 'byse_pow_solved'));
    assert.ok(diagnostics.some(item => item.event === 'byse_verify_ok'));
    assert.ok(diagnostics.some(item => item.event === 'byse_playback_ok'));
    assert.ok(diagnostics.some(item => item.event === 'byse_decrypt_ok'));
    assert.ok(diagnostics.some(item => item.event === 'byse_sources_found'));
  } finally {
    global.fetch = originalFetch;
    if (originalDisableTls === undefined) delete globalThis.__byseDisableTlsTransport;
    else globalThis.__byseDisableTlsTransport = originalDisableTls;
  }
  console.log('DMDAMedia Byse native PoW/playback tests passed.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });

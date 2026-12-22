'use strict';

const crypto = require('node:crypto');
const { webcrypto } = crypto;
const sessions = globalThis.__byseFingerprintSessions || (globalThis.__byseFingerprintSessions = new Map());

function base64url(value) {
  return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function makeClientFingerprint(userAgent) {
  const ua = String(userAgent || 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36');
  const versionMatch = ua.match(/Chrome\/([0-9.]+)/i);
  const version = versionMatch?.[1] || '131.0.0.0';
  const platformVersion = (ua.match(/Android ([0-9.]+)/i) || [])[1] || '15';
  const architecture = /Android/i.test(ua) ? 'arm' : 'x86';
  const bitness = '64';
  const seed = [ua, platformVersion, architecture, bitness].join('|');
  const hash = label => crypto.createHash('sha256').update(label + '|' + seed).digest('hex');
  return {
    user_agent: ua,
    architecture,
    bitness,
    platform: 'Android',
    platform_version: platformVersion,
    model: '',
    ua_full_version: version,
    brand_full_versions: [
      { brand: 'Not_A Brand', version: '24.0.0.0' },
      { brand: 'Chromium', version },
      { brand: 'Google Chrome', version }
    ],
    pixel_ratio: 3,
    screen_width: 360,
    screen_height: 780,
    color_depth: 24,
    languages: ['hu-HU', 'hu', 'en-US', 'en'],
    timezone: 'Europe/Budapest',
    hardware_concurrency: 8,
    device_memory: 8,
    touch_points: 10,
    webgl_vendor: 'Google Inc.',
    webgl_renderer: 'ANGLE (Google, Vulkan 1.3.0)',
    webgl_params_hash: hash('webgl-params'),
    canvas_hash: hash('canvas'),
    audio_hash: hash('audio'),
    fonts_hash: hash('fonts'),
    codecs_hash: hash('codecs'),
    media_devices: ['audioinput', 'audiooutput', 'videoinput'],
    pointer_type: 'touch',
    extra: { vendor: 'Google Inc.', appVersion: ua.startsWith('Mozilla/') ? ua.slice(8) : ua }
  };
}

function entropyLevel(client) {
  const signals = [
    client.canvas_hash,
    client.audio_hash,
    client.hardware_concurrency,
    client.device_memory,
    client.pointer_type,
    client.fonts_hash,
    client.webgl_vendor || client.webgl_renderer
  ].filter(Boolean).length;
  if (!client.brand_full_versions?.length) return 'low';
  return signals < 3 ? 'medium' : 'high';
}

async function createByseFingerprint(origin, request, diagnostic = () => {}, userAgent = '') {
  let state = sessions.get(origin);
  if (!state) {
    const pair = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
    );
    const exportedJwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
    state = {
      viewerId: crypto.randomUUID(),
      deviceId: crypto.randomUUID(),
      privateKey: pair.privateKey,
      publicKey: { kty: 'EC', crv: 'P-256', x: exportedJwk.x, y: exportedJwk.y },
      cachedFingerprint: null,
      cachedExpiry: 0
    };
    sessions.set(origin, state);
  }

  if (state.cachedFingerprint && state.cachedExpiry > Date.now() + 30000) {
    diagnostic('byse_attestation_cache_hit', { viewerId: state.cachedFingerprint.viewer_id });
    return state.cachedFingerprint;
  }

  const identityCookie = 'byse_viewer_id=' + encodeURIComponent(state.viewerId) +
    '; byse_device_id=' + encodeURIComponent(state.deviceId);

  const challenge = await request('access_challenge', origin + '/api/videos/access/challenge', 'POST', undefined, { Cookie: identityCookie });
  if (!challenge.ok || !challenge.json?.challenge_id || !challenge.json?.nonce) {
    throw new Error('Access challenge rejected (HTTP ' + challenge.status + ')');
  }

  const client = makeClientFingerprint(userAgent);
  const storageId = state.viewerId + ':' + state.deviceId;
  const storage = {
    cookie: state.viewerId,
    local_storage: state.viewerId,
    indexed_db: storageId,
    cache_storage: storageId
  };
  const attributes = { entropy: entropyLevel(client) };
  const signature = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    state.privateKey,
    new TextEncoder().encode(String(challenge.json.nonce))
  );
  const attestBody = {
    viewer_id: state.viewerId,
    device_id: state.deviceId,
    challenge_id: challenge.json.challenge_id,
    nonce: challenge.json.nonce,
    signature: base64url(signature),
    public_key: state.publicKey,
    client,
    storage,
    attributes
  };
  const attest = await request('access_attest', origin + '/api/videos/access/attest', 'POST', attestBody, { Cookie: identityCookie });
  if (!attest.ok || !attest.json) {
    throw new Error('Access attestation rejected (HTTP ' + attest.status + '): ' + String(attest.body || '').slice(0, 3000));
  }
  const data = attest.json.data || attest.json;
  const token = data.token || attest.json.token;
  if (!token) throw new Error('Access attestation response has no token');

  const result = {
    token,
    viewer_id: data.viewer_id || state.viewerId,
    device_id: data.device_id || state.deviceId,
    confidence: data.confidence ?? null,
    expires_at: data.expires_at ?? null
  };
  const expiryValue = result.expires_at;
  const expiryMs = typeof expiryValue === 'number'
    ? (expiryValue < 1e12 ? expiryValue * 1000 : expiryValue)
    : Date.parse(expiryValue || '');
  state.cachedFingerprint = result;
  state.cachedExpiry = Number.isFinite(expiryMs) ? expiryMs : 0;
  diagnostic('byse_attestation_complete', {
    viewerId: result.viewer_id,
    confidence: result.confidence,
    expiresAt: result.expires_at
  });
  return result;
}

module.exports = { createByseFingerprint, makeClientFingerprint, entropyLevel };

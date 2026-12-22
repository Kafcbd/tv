'use strict';

const crypto = require('node:crypto');
const { webcrypto } = crypto;

const USER_AGENT = 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const APP_VERSION = USER_AGENT.replace(/^Mozilla\//, '');
const sessions = globalThis.__byseFingerprintSessions || (globalThis.__byseFingerprintSessions = new Map());

function base64url(value) {
  return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function makeClientFingerprint(userAgent) {
  const ua = String(userAgent || 'Mozilla/5.0');
  const isAndroid = /Android/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const version = (ua.match(/(?:Chrome|Chromium)\\/([0-9.]+)/i) || [])[1] || '';
  const hints = {
    architecture: '',
    bitness: '',
    platform: isAndroid ? 'Android' : isWindows ? 'Windows' : '',
    platform_version: isAndroid ? ((ua.match(/Android ([0-9.]+)/i) || [])[1] || '') : isWindows ? '10.0.0' : '',
    model: '',
    ua_full_version: version,
    brand_full_versions: version ? [
      { brand: 'Google Chrome', version },
      { brand: 'Chromium', version }
    ] : []
  };
  return {
    user_agent: ua,
    ...hints,
    pixel_ratio: 1,
    screen_width: 0,
    screen_height: 0,
    color_depth: 24,
    languages: ['hu-HU', 'hu', 'en-US', 'en'],
    timezone: 'Europe/Budapest',
    hardware_concurrency: 4,
    device_memory: 4,
    touch_points: 5,
    webgl_vendor: '',
    webgl_renderer: '',
    webgl_params_hash: '',
    canvas_hash: '',
    audio_hash: '',
    fonts_hash: '',
    codecs_hash: '',
    media_devices: [],
    pointer_type: 'touch',
    extra: { vendor: 'Google Inc.', appVersion: ua.replace(/^Mozilla\\//, '') }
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
  return signals < 3 || !client.brand_full_versions ? 'low' : 'medium';
}

async function createByseFingerprint(origin, request, diagnostic = () => {}, userAgent = '') {
  let state = sessions.get(origin);
  if (!state) {
    const pair = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
    );
    state = {
      viewerId: crypto.randomUUID(),
      deviceId: crypto.randomUUID(),
      privateKey: pair.privateKey,
      publicKey: await webcrypto.subtle.exportKey('jwk', pair.publicKey)
    };
    sessions.set(origin, state);
  }

  const challenge = await request('access_challenge', origin + '/api/videos/access/challenge', 'POST', {});
  if (!challenge.ok || !challenge.json?.challenge_id || !challenge.json?.nonce) {
    throw new Error('Access challenge rejected (HTTP ' + challenge.status + ')');
  }

  const client = makeClientFingerprint(userAgent);
  const storageId = state.viewerId + ':' + state.deviceId;
  const storage = {
    cookie: storageId,
    local_storage: storageId,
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
  const attest = await request('access_attest', origin + '/api/videos/access/attest', 'POST', attestBody);
  if (!attest.ok || !attest.json) {
    throw new Error('Access attestation rejected (HTTP ' + attest.status + ')');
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
  diagnostic('byse_attestation_complete', {
    viewerId: result.viewer_id,
    confidence: result.confidence,
    expiresAt: result.expires_at
  });
  return result;
}

module.exports = { createByseFingerprint, makeClientFingerprint, entropyLevel };

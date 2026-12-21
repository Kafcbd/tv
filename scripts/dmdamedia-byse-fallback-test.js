'use strict';

const assert = require('node:assert/strict');
const { extractByseStreams, isByseHosterUrl } = require('../src/scrapers/dmdamedia');
const { isAllowedDMDAMediaExternalStream } = require('../src/addon');

async function run() {
  assert.equal(isByseHosterUrl('https://bysefujedu.com/e/9ehec1ki6aed'), true);
  assert.equal(isByseHosterUrl('https://example.com/e/9ehec1ki6aed'), false);

  const originalFetch = global.fetch;
  const calls = [];
  const response = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
  global.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), headers: options.headers || {} });
    if (String(url).endsWith('/api/videos/testcode/')) return response(404, { error: 'not found' });
    if (String(url).endsWith('/embed/details')) return response(200, { code: 'testcode', title: 'Visszaterok S03E04 - test' });
    if (String(url).endsWith('/embed/settings')) return response(200, { code: 'testcode', captcha_required: true, subtitle: { language: 'Hungarian' } });
    throw new Error('Unexpected Byse request: ' + url);
  };
  try {
    const diagnostics = [];
    const parentPage = 'https://dmdamedia.hu/a_visszaterok_the100/3.evad/4.resz';
    const result = await extractByseStreams('https://bysefujedu.com/e/testcode', diagnostics, parentPage);
    assert.equal(result.requiresExternalFallback, true);
    assert.equal(result.reason, 'captcha_required');
    assert.equal(result.videoTitle, 'Visszaterok S03E04 - test');
    assert.ok(diagnostics.some(item => item.event === 'byse_captcha_required'));
    assert.equal(calls.length, 3, 'must stop after metadata/settings if an interactive CAPTCHA is required');
    assert.equal(calls.some(item => /\/captcha(?:\/|$)/.test(item.url)), false, 'must not attempt CAPTCHA automation');
    const modernCall = calls.find(item => item.url.endsWith('/embed/settings'));
    assert.equal(modernCall.headers['X-Embed-Origin'], 'https://dmdamedia.hu');
    assert.equal(modernCall.headers['X-Embed-Referer'], parentPage);
    assert.equal(modernCall.headers['X-Embed-Parent'], parentPage);
  } finally {
    global.fetch = originalFetch;
  }

  const valid = { source: 'dmdamedia', externalUrl: 'https://dmdamedia.hu/a_visszaterok_the100/3.evad/4.resz?a=filemoon#lejatszo' };
  assert.equal(isAllowedDMDAMediaExternalStream(valid), true);
  assert.equal(isAllowedDMDAMediaExternalStream({ ...valid, externalUrl: 'https://bysefujedu.com/e/testcode' }), false);
  assert.equal(isAllowedDMDAMediaExternalStream({ ...valid, externalUrl: 'http://dmdamedia.hu/a_visszaterok_the100' }), false);
  assert.equal(isAllowedDMDAMediaExternalStream({ ...valid, source: 'other-scraper' }), false);
  assert.equal(isAllowedDMDAMediaExternalStream({ ...valid, url: 'https://media.example/video.mp4' }), false);

  console.log('DMDAMedia Byse fallback tests passed.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });

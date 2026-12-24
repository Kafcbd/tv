'use strict';

const host = 'bysefujedu.com';
const code = '7tzp3c9kr0zl';
const origin = 'https://' + host;
const embed = origin + '/e/' + code;
const cookies = new Map();

function cookieHeader() {
  return [...cookies.entries()].map(([name, value]) => name + '=' + value).join('; ');
}

function saveCookies(headers) {
  const values = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : [headers.get('set-cookie')].filter(Boolean);
  for (const value of values) {
    const pair = String(value).split(';', 1)[0];
    const index = pair.indexOf('=');
    if (index > 0) cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
}

async function probe(label, path, method = 'GET', body) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Origin': origin,
    'Referer': embed,
    ...(cookieHeader() ? { Cookie: cookieHeader() } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
  };
  try {
    const response = await fetch(origin + path, {
      method, headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(12000)
    });
    saveCookies(response.headers);
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    console.log(JSON.stringify({
      label, method, status: response.status,
      contentType: response.headers.get('content-type'),
      location: response.headers.get('location'),
      setCookieNames: [...cookies.keys()],
      body: text.slice(0, 900),
      jsonKeys: json && typeof json === 'object' ? Object.keys(json) : []
    }));
    return response.status;
  } catch (error) {
    console.log(JSON.stringify({ label, method, error: error.message }));
    return null;
  }
}

(async () => {
  // Match the resolver's request order and preserve cookies between calls.
  await probe('details', '/api/videos/' + encodeURIComponent(code) + '/embed/details');
  await probe('settings', '/api/videos/' + encodeURIComponent(code) + '/embed/settings');
  await probe('global_access_challenge_post', '/api/videos/access/challenge', 'POST', {});
  await probe('global_access_challenge_get', '/api/videos/access/challenge', 'GET');
  await probe('embed_captcha_post', '/api/videos/' + encodeURIComponent(code) + '/embed/captcha', 'POST', {});
})().catch(error => { console.error(error); process.exitCode = 1; });

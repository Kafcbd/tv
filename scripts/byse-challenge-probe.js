'use strict';

const sourceHost = 'bysefujedu.com';
const code = '7tzp3c9kr0zl';
const sourceOrigin = 'https://' + sourceHost;
const sourceEmbed = sourceOrigin + '/e/' + code;
const jars = new Map();

function jarFor(origin) {
  if (!jars.has(origin)) jars.set(origin, new Map());
  return jars.get(origin);
}

function cookieHeader(origin) {
  return [...jarFor(origin).entries()].map(([name, value]) => name + '=' + value).join('; ');
}

function saveCookies(origin, headers) {
  const values = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : [headers.get('set-cookie')].filter(Boolean);
  for (const value of values) {
    const pair = String(value).split(';', 1)[0];
    const index = pair.indexOf('=');
    if (index > 0) jarFor(origin).set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  }
}

async function probe(origin, referer, label, path, method = 'GET', body) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Origin': origin,
    'Referer': referer,
    ...(cookieHeader(origin) ? { Cookie: cookieHeader(origin) } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
  };
  try {
    const response = await fetch(origin + path, {
      method, headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(12000)
    });
    saveCookies(origin, response.headers);
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    console.log(JSON.stringify({
      origin, label, method, status: response.status,
      contentType: response.headers.get('content-type'),
      location: response.headers.get('location'),
      cookieNames: [...jarFor(origin).keys()],
      body: text.slice(0, 900),
      jsonKeys: json && typeof json === 'object' ? Object.keys(json) : [],
      embedFrameUrl: json?.embed_frame_url || null
    }));
    return json;
  } catch (error) {
    console.log(JSON.stringify({ origin, label, method, error: error.message }));
    return null;
  }
}

(async () => {
  const details = await probe(
    sourceOrigin, sourceEmbed, 'source_details',
    '/api/videos/' + encodeURIComponent(code) + '/embed/details'
  );
  await probe(
    sourceOrigin, sourceEmbed, 'source_settings',
    '/api/videos/' + encodeURIComponent(code) + '/embed/settings'
  );

  const frameUrl = details?.embed_frame_url;
  if (!frameUrl) {
    console.log(JSON.stringify({ label: 'frame_origin_probe', skipped: 'details did not return embed_frame_url' }));
    return;
  }
  const frame = new URL(frameUrl);
  const frameOrigin = frame.origin;
  const frameReferer = frame.href;

  await probe(frameOrigin, frameReferer, 'frame_page', frame.pathname + frame.search);
  await probe(frameOrigin, frameReferer, 'frame_access_challenge_post', '/api/videos/access/challenge', 'POST', {});
  await probe(frameOrigin, frameReferer, 'frame_embed_captcha_post',
    '/api/videos/' + encodeURIComponent(code) + '/embed/captcha', 'POST', {});
  await probe(frameOrigin, frameReferer, 'frame_details',
    '/api/videos/' + encodeURIComponent(code) + '/embed/details');
  await probe(sourceOrigin, sourceEmbed, 'source_access_challenge_post',
    '/api/videos/access/challenge', 'POST', {});
  await probe(sourceOrigin, sourceEmbed, 'source_embed_captcha_post',
    '/api/videos/' + encodeURIComponent(code) + '/embed/captcha', 'POST', {});
})().catch(error => { console.error(error); process.exitCode = 1; });

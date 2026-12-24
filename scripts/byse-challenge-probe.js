'use strict';

const sourceOrigin = 'https://bysefujedu.com';
const code = '7tzp3c9kr0zl';
const sourceEmbed = sourceOrigin + '/e/' + code;
const parentPage = 'https://dmdamedia.hu/dexter/1.evad/1.resz';
const jars = new Map();

function jarFor(origin) {
  if (!jars.has(origin)) jars.set(origin, new Map());
  return jars.get(origin);
}

function cookiesFor(origin) {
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

async function request(origin, url, referer, label, method = 'GET', body) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Origin': origin,
    'Referer': referer,
    'X-Embed-Origin': 'https://dmdamedia.hu',
    'X-Embed-Referer': parentPage,
    'X-Embed-Parent': parentPage,
    ...(cookiesFor(origin) ? { Cookie: cookiesFor(origin) } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
  };
  try {
    const response = await fetch(url, {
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
      label, status: response.status,
      contentType: response.headers.get('content-type'),
      location: response.headers.get('location'),
      cookieNames: [...jarFor(origin).keys()],
      body: text.slice(0, 500),
      jsonKeys: json && typeof json === 'object' ? Object.keys(json) : [],
      embedFrameUrl: json?.embed_frame_url || null
    }));
    return { response, text, json };
  } catch (error) {
    console.log(JSON.stringify({ label, error: error.message }));
    return null;
  }
}

(async () => {
  const detail = await request(
    sourceOrigin,
    sourceOrigin + '/api/videos/' + encodeURIComponent(code) + '/embed/details',
    sourceEmbed,
    'source_details'
  );
  const frameUrl = detail?.json?.embed_frame_url;
  if (!frameUrl) throw new Error('Byse details did not return embed_frame_url');
  const frame = new URL(frameUrl);
  const framePage = await request(frame.origin, frame.href, parentPage, 'frame_page');
  if (framePage?.text) {
    const assets = [...framePage.text.matchAll(/<script[^>]+src=["']([^"']+\.js(?:\?[^"']*)?)["']/gi)]
      .map(match => new URL(match[1], frame.origin).href);
    console.log(JSON.stringify({ label: 'frontend_assets', count: assets.length, assets }));
    for (const asset of assets.slice(0, 8)) {
      const loaded = await request(frame.origin, asset, frame.href, 'frontend_asset');
      if (!loaded?.text) continue;
      const source = loaded.text;
      const patterns = [/access\/challenge/gi, /captcha\/verify/gi, /embed\/captcha/gi, /\/playback/gi, /embed\/details/gi];
      const snippets = [];
      for (const pattern of patterns) {
        let match, count = 0;
        while ((match = pattern.exec(source)) && count++ < 4) {
          snippets.push(source.slice(Math.max(0, match.index - 220), Math.min(source.length, match.index + 420)));
        }
      }
      console.log(JSON.stringify({ label: 'frontend_routes', asset, snippets }));
    }
  }

  for (const assetPath of [
    '/assets/videoPagesBundle-BMETAW6D.js',
    '/assets/pow-vUyNeC_7.js',
    '/assets/frontPagesBundle-Cc-1fwCd.js',
    '/assets/index-BtAl4LEK.js'
  ]) {
    const loaded = await request(frame.origin, frame.origin + assetPath, frame.href, 'application_chunk');
    if (!loaded?.text) continue;
    const source = loaded.text;
    const patterns = [
      new RegExp('access/challenge', 'gi'),
      new RegExp('captcha/verify', 'gi'),
      new RegExp('embed/captcha', 'gi'),
      new RegExp('/playback', 'gi'),
      new RegExp('embed/details', 'gi'),
      new RegExp('api/videos', 'gi'),
      new RegExp('pow_nonce', 'gi'),
      new RegExp('pow_difficulty', 'gi'),
      new RegExp('sessionToken', 'gi'),
      new RegExp('cr\\s*=\\s*\\(', 'gi'),
      new RegExp('Wt\\s*=\\s*\\(', 'gi'),
      new RegExp('baseURL', 'gi'),
      new RegExp('apiBase', 'gi'),
      new RegExp('https://', 'gi')
    ];
    const snippets = [];
    for (const pattern of patterns) {
      let match, count = 0;
      while ((match = pattern.exec(source)) && count++ < 8) {
        snippets.push(source.slice(Math.max(0, match.index - 260), Math.min(source.length, match.index + 520)));
      }
    }
    console.log(JSON.stringify({ label: 'chunk_route_scan', assetPath, sourceLength: source.length, snippets }));
  }


  const apiOrigin = 'https://api.byse.sx';
  await request(apiOrigin, apiOrigin + '/api/videos/access/challenge', frame.href, 'api_domain_access_challenge');
  await request(apiOrigin, apiOrigin + '/api/videos/' + encodeURIComponent(code) + '/embed/details', frame.href, 'api_domain_details');
  const indexChunk = await request(frame.origin, frame.origin + '/assets/index-BtAl4LEK.js', frame.href, 'frontend_index_config');
  if (indexChunk?.text) {
    for (const term of ['api.byse.sx', 'location.origin', 'apiBaseUrl', 'baseURL', 'const C=', 'C=()=>', 'C=']) {
      const snippets = [];
      let at = -1, count = 0;
      while ((at = indexChunk.text.indexOf(term, at + 1)) >= 0 && count++ < 6) {
        snippets.push(indexChunk.text.slice(Math.max(0, at - 240), Math.min(indexChunk.text.length, at + 520)));
      }
      if (snippets.length) console.log(JSON.stringify({ label: 'index_config_scan', term, snippets }));
    }
  }



  const powBundle = await request(frame.origin, frame.origin + '/assets/pow-vUyNeC_7.js', frame.href, 'pow_bundle_targeted');
  if (powBundle?.text) {
    const source = powBundle.text;
    console.log(JSON.stringify({ label: 'pow_bundle_exports', tail: source.slice(-2400) }));
    for (const term of ['Oe=', 'hs=', 'pow_nonce', 'difficulty', 'argon2', 'sha256', 'blake3', 'nonce']) {
      const snippets = [];
      let at = -1, count = 0;
      while ((at = source.indexOf(term, at + 1)) >= 0 && count++ < 5) {
        snippets.push(source.slice(Math.max(0, at - 240), Math.min(source.length, at + 500)));
      }
      if (snippets.length) console.log(JSON.stringify({ label: 'pow_algorithm_scan', term, snippets }));
    }
  }

  for (const [label, origin] of [
    ['frame_minimal_challenge', frame.origin],
    ['source_minimal_challenge', sourceOrigin]
  ]) {
    try {
      const response = await fetch(origin + '/api/videos/access/challenge', {
        method: 'POST',
        credentials: 'include',
        signal: AbortSignal.timeout(12000)
      });
      const body = await response.text();
      console.log(JSON.stringify({
        label, status: response.status,
        contentType: response.headers.get('content-type'),
        body: body.slice(0, 700)
      }));
    } catch (error) {
      console.log(JSON.stringify({ label, error: error.message }));
    }
  }

  await request(frame.origin, frame.origin + '/api/videos/access/challenge', frame.href, 'frame_access_challenge');
  await request(frame.origin, frame.origin + '/api/videos/' + encodeURIComponent(code) + '/embed/captcha', frame.href, 'frame_captcha', 'POST', {});
  await request(sourceOrigin, sourceOrigin + '/api/videos/access/challenge', sourceEmbed, 'source_access_challenge');
  await request(sourceOrigin, sourceOrigin + '/api/videos/' + encodeURIComponent(code) + '/embed/captcha', sourceEmbed, 'source_captcha', 'POST', {});
})().catch(error => { console.error(error); process.exitCode = 1; });

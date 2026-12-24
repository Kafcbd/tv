'use strict';

const code = '7tzp3c9kr0zl';
const sourceOrigin = 'https://bysefujedu.com';
const sourceEmbed = sourceOrigin + '/e/' + code;

async function getJson(url, label) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(12000)
  });
  const body = await response.text();
  let json = null;
  try { json = body ? JSON.parse(body) : null; } catch {}
  console.log(JSON.stringify({
    label,
    status: response.status,
    contentType: response.headers.get('content-type'),
    jsonKeys: json && typeof json === 'object' ? Object.keys(json) : [],
    body: body.slice(0, 500)
  }));
  return { response, json };
}

async function postChallenge(origin, label) {
  const response = await fetch(origin + '/api/videos/access/challenge', {
    method: 'POST',
    credentials: 'include',
    signal: AbortSignal.timeout(12000)
  });
  const body = await response.text();
  console.log(JSON.stringify({
    label,
    status: response.status,
    contentType: response.headers.get('content-type'),
    body: body.slice(0, 500)
  }));
  return response.status;
}

(async () => {
  const details = await getJson(
    sourceOrigin + '/api/videos/' + encodeURIComponent(code) + '/embed/details',
    'details'
  );
  await getJson(
    sourceOrigin + '/api/videos/' + encodeURIComponent(code) + '/embed/settings',
    'settings'
  );

  const frameUrl = details.json?.embed_frame_url;
  if (!frameUrl) throw new Error('Byse details response has no embed_frame_url');
  const frame = new URL(frameUrl);
  const framePage = await fetch(frame.href, {
    headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://dmdamedia.hu/dexter/1.evad/1.resz' },
    signal: AbortSignal.timeout(12000)
  });
  console.log(JSON.stringify({
    label: 'embed_frame',
    status: framePage.status,
    origin: frame.origin,
    path: frame.pathname,
    contentType: framePage.headers.get('content-type')
  }));

  // The official frontend calls this endpoint with POST + credentials: include,
  // without a JSON body or custom proxy/IP headers.
  await postChallenge(frame.origin, 'frame_access_challenge');
  await postChallenge(sourceOrigin, 'source_access_challenge');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

const assert = require('node:assert/strict');
const { mapVkStream, extractVkMediaCandidates, extractVkApiCandidates } = require('../src/scrapers/sorozat_cc');
const resolved = {
  url: 'https://vkvd345.okcdn.ru/video.m3u8?token=redacted',
  quality: '720p', height: 720, format: 'dash_ondemand',
  requestHeaders: {
    Referer: 'https://vk.com/video_ext.php?oid=-1&id=15727395612767',
    Origin: 'https://vk.com',
    'User-Agent': 'VK test user agent'
  }
};
const stream = mapVkStream(resolved, {type:'series',hungarianTitle:'A visszatérők',season:3,episode:4});
assert.ok(stream);
assert.equal(stream.embed.provider, 'vk.com');
assert.equal(stream.embed.format, 'dash_ondemand');
assert.equal(stream.embed.cdnHost, 'vkvd345.okcdn.ru');
assert.equal(stream.behaviorHints.proxyHeaders.request.Referer, resolved.requestHeaders.Referer);
assert.equal(stream.behaviorHints.proxyHeaders.request.Origin, 'https://vk.com');
assert.equal(stream.behaviorHints.proxyHeaders.request['User-Agent'], 'VK test user agent');
assert.equal(stream.quality, '720p');
// VK's DASH_SEP provider can expose an extensionless CDN URL under a dash_sep key.
const dashSepCandidates = extractVkMediaCandidates(JSON.stringify({
  dash_sep: 'https://vkvd345.okcdn.ru/?token=fixture'
}), 'https://vk.com/video_ext.php?oid=-1&id=15727395612767');
assert.equal(dashSepCandidates.length, 1);
assert.equal(dashSepCandidates[0].format, 'dash_sep');
assert.equal(dashSepCandidates[0].height, 720);
const dashSepStream = mapVkStream({
  ...dashSepCandidates[0],
  quality: dashSepCandidates[0].height + 'p',
  requestHeaders: resolved.requestHeaders
}, {type:'series',hungarianTitle:'A visszatérők',season:3,episode:4});
assert.ok(dashSepStream);
assert.equal(dashSepStream.embed.format, 'dash_sep');
assert.equal(dashSepStream.embed.cdnHost, 'vkvd345.okcdn.ru');
assert.equal(dashSepStream.quality, '720p');


const encodedApiCandidates = extractVkApiCandidates(JSON.stringify({
  player: {
    params: JSON.stringify({
      url720: 'https://vkvd345.okcdn.ru/video720.mp4?token=fixture\\u0026expires=123',
      dash_sep: 'https://vkvd345.okcdn.ru/?token=separate'
    })
  }
}), 'https://vk.com/video_ext.php?oid=-1&id=15727395612767');
assert.equal(encodedApiCandidates.length, 2);
assert.equal(encodedApiCandidates[0].format, 'url720');
assert.equal(encodedApiCandidates[0].height, 720);
assert.match(encodedApiCandidates[0].url, /token=fixture&expires=123/);
assert.equal(encodedApiCandidates[1].format, 'dash_sep');
// Prefer VK's separate DASH representation over a progressive MP4 so the
// downstream player can expose any language-tagged audio tracks in the MPD.
assert.equal(encodedApiCandidates[0].format, 'dash_sep');

// Reject unrelated third-party MP4 URLs even if they are embedded in VK HTML.
const unrelatedCandidates = extractVkMediaCandidates(JSON.stringify({
  url1080: 'https://unrelated.example/video.mp4'
}), 'https://vk.com/video_ext.php?oid=-1&id=15727395612767');
assert.equal(unrelatedCandidates.length, 0);

console.log('Sorozat.cc VK playback-header tests passed');

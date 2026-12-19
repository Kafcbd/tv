const assert = require('node:assert/strict');
const { mapVkStream, extractVkMediaCandidates, extractVkApiCandidates, summarizeVkAudioMetadata } = require('../src/scrapers/sorozat_cc');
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
assert.equal(encodedApiCandidates[0].format, 'dash_sep');
assert.equal(encodedApiCandidates[1].format, 'url720');
assert.equal(encodedApiCandidates[1].height, 720);
assert.match(encodedApiCandidates[1].url, /token=fixture&expires=123/);
// VK's DASH_SEP URL is a DASH manifest; the player must receive it intact so
// it can discover the manifest's language-tagged audio AdaptationSets.


const audioMetadata = summarizeVkAudioMetadata(JSON.stringify({
  player: { audio_tracks: [
    { id: 1, lang: 'en', label: 'English', codec: 'mp4a.40.2', url: 'https://vkvd345.okcdn.ru/audio.m4a?token=secret' },
    { id: 2, lang: 'hu', label: 'Magyar', codec: 'mp4a.40.2', url: 'https://vkvd345.okcdn.ru/hu.m4a?sig=secret' }
  ] },
  auth_token: 'must-not-leak'
}));
assert.ok(audioMetadata.findings.some(item => JSON.stringify(item).includes('Magyar')));
assert.ok(audioMetadata.findings.some(item => JSON.stringify(item).includes('"lang":"hu"')));
assert.ok(!JSON.stringify(audioMetadata).includes('must-not-leak'));
assert.ok(!JSON.stringify(audioMetadata).includes('token=secret'));
assert.ok(!JSON.stringify(audioMetadata).includes('sig=secret'));

// Reject unrelated third-party MP4 URLs even if they are embedded in VK HTML.
const unrelatedCandidates = extractVkMediaCandidates(JSON.stringify({
  url1080: 'https://unrelated.example/video.mp4'
}), 'https://vk.com/video_ext.php?oid=-1&id=15727395612767');
assert.equal(unrelatedCandidates.length, 0);

console.log('Sorozat.cc VK playback-header tests passed');

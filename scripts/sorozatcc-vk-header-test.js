const assert = require('node:assert/strict');
const { mapVkStream } = require('../src/scrapers/sorozat_cc');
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
console.log('Sorozat.cc VK playback-header tests passed');

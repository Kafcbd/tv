const assert = require('node:assert/strict');
const { mapVkStream, extractVkMediaCandidates, extractVkApiCandidates, summarizeVkAudioMetadata, summarizeVkPlayerScripts, summarizeVkPlayerScriptText } = require('../src/scrapers/sorozat_cc');
const resolved = {
  url: 'https://vkvd345.okcdn.ru/?token=redacted',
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
assert.equal(stream.type, 'dash');
assert.equal(stream.behaviorHints.notWebReady, true);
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
assert.equal(dashSepStream.type, 'dash');
assert.equal(dashSepStream.embed.cdnHost, 'vkvd345.okcdn.ru');
assert.equal(dashSepStream.quality, '720p');

const multiAudioCandidates = extractVkMediaCandidates(JSON.stringify({
  dash_sep: 'https://vkvd345.okcdn.ru/?token=separate',
  dash_streams: 'https://vk6-3.vkuser.net/?token=multi'
}), 'https://vk.com/video_ext.php?oid=-1&id=15727395612767');
assert.equal(multiAudioCandidates.length, 2);
assert.equal(multiAudioCandidates[0].format, 'dash_streams');
assert.equal(multiAudioCandidates[0].host, 'vk6-3.vkuser.net');
const multiAudioStream = mapVkStream({
  ...multiAudioCandidates[0],
  quality: multiAudioCandidates[0].height + 'p',
  requestHeaders: resolved.requestHeaders
}, {type:'series',hungarianTitle:'A visszatérők',season:3,episode:4});
assert.ok(multiAudioStream);
assert.equal(multiAudioStream.embed.format, 'dash_streams');
assert.equal(multiAudioStream.type, 'dash');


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
  auth_token: 'must-not-leak',
  track_code: 'video_private_track_code'
}));
assert.ok(audioMetadata.findings.some(item => JSON.stringify(item).includes('Magyar')));
assert.ok(audioMetadata.findings.some(item => JSON.stringify(item).includes('"lang":"hu"')));
assert.ok(!JSON.stringify(audioMetadata).includes('must-not-leak'));
assert.ok(!JSON.stringify(audioMetadata).includes('token=secret'));
assert.ok(!JSON.stringify(audioMetadata).includes('sig=secret'));
assert.ok(!JSON.stringify(audioMetadata).includes('video_private_track_code'));

// Reject unrelated third-party MP4 URLs even if they are embedded in VK HTML.
const unrelatedCandidates = extractVkMediaCandidates(JSON.stringify({
  url1080: 'https://unrelated.example/video.mp4'
}), 'https://vk.com/video_ext.php?oid=-1&id=15727395612767');
assert.equal(unrelatedCandidates.length, 0);


const playerScripts = summarizeVkPlayerScripts(
  '<script src="/assets/player.js?token=secret"></script>' +
  '<script src="https://vk.com/video_ext.php?sig=secret"></script>' +
  '<script src="https://evil.example/player.js"></script>',
  'https://vk.com/video_ext.php?oid=-1&id=123'
);
assert.equal(playerScripts.length, 2);
assert.equal(playerScripts[0].host, 'vk.com');
assert.equal(playerScripts[0].path, '/assets/player.js');
assert.equal(playerScripts[1].host, 'vk.com');
assert.equal(playerScripts[1].path, '/video_ext.php');
assert.ok(!JSON.stringify(playerScripts).includes('secret'));

const scriptSummary = summarizeVkPlayerScriptText(
  'const audioTracks=[{id:2,lang:"hu",label:"Magyar"}];' +
  'fetch("/al_video.php?act=show&token=secret&tkn=private");' +
  'const track_code="video_private_track_code";' +
  'const trackUrl="https://vkvd345.okcdn.ru/audio.m4a?sig=secret";'
);
assert.ok(scriptSummary.findings.some(value => value.includes('Magyar')));
assert.ok(scriptSummary.findings.some(value => value.includes('al_video.php')));
assert.ok(!JSON.stringify(scriptSummary).includes('token=secret'));
assert.ok(!JSON.stringify(scriptSummary).includes('sig=secret'));
assert.ok(!JSON.stringify(scriptSummary).includes('tkn=private'));
assert.ok(!JSON.stringify(scriptSummary).includes('video_private_track_code'));
assert.ok(scriptSummary.keywordCounts.audio_language_config >= 0);
assert.ok(Array.isArray(scriptSummary.targetedFindings));
assert.ok(scriptSummary.targetedFindings.some(item => item.category === 'audio_track_collection'));
assert.ok(scriptSummary.targetedFindings.some(item => item.category === 'video_api'));
assert.ok(scriptSummary.targetedFindings.every(item => !JSON.stringify(item).includes('token=secret')));

const targetedPlayerScript = summarizeVkPlayerScriptText(
  'function chooseTrack(){const audioLanguages=true;const chooseFirstAudioStreamFromAdaptationSet=true;' +
  'const audioTracks=[{id:"hu-track",lang:"hu"}];selectAudioTrack("hu-track");' +
  'player.setAudioStream({id:"hu-track",language:"hu"});this.desiredState.audioStream.startTransitionTo(track);' +
  'fetch("/audio/track/select?token=secret");}'
);
assert.ok(targetedPlayerScript.keywordCounts.audio_language_config > 0);
assert.ok(targetedPlayerScript.keywordCounts.default_audio_selection > 0);
assert.ok(targetedPlayerScript.keywordCounts.audio_track_collection > 0);
assert.ok(targetedPlayerScript.targetedFindings.some(item => item.category === 'audio_track_selection'));
assert.ok(targetedPlayerScript.requestContexts.some(item => item.category === 'audio_related_request'));
assert.ok(!JSON.stringify(targetedPlayerScript).includes('token=secret'));
assert.ok(targetedPlayerScript.symbolContexts.some(item => item.category === 'set_audio_stream_call'));
assert.ok(targetedPlayerScript.symbolContexts.some(item => item.category === 'audio_stream_state_symbol'));

console.log('Sorozat.cc VK playback-header tests passed');

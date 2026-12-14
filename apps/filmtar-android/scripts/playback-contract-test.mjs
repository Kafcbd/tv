import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const main=readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
const native=readFileSync(new URL('../native-player/android/src/main/java/hu/filmtar/nativeplayer/ExternalPlayerPlugin.java',import.meta.url),'utf8');
const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));

assert.match(main,/behaviorHints\?\.proxyHeaders\?\.request/,'proxyHeaders.request must be consumed');
assert.match(main,/VideoPlayer\.initPlayer\([\s\S]*?headers/,'native Media3 player must receive source headers');
assert.match(main,/VideoPlayer\.isPlaying/,'native startup must be checked before the 5-second fallback');
assert.match(main,/Date\.now\(\)\s*\+\s*5000/,'native playback must have a 5-second startup deadline');
assert.match(main,/xhrSetup:[\s\S]*setRequestHeader/,'HLS.js must attach available request headers');
assert.match(main,/ExternalPlayer\.open\([\s\S]*?headers/,'external Android player must receive source headers');
assert.equal(pkg.dependencies['@capgo/capacitor-video-player'],'9.0.2','Capacitor 9-compatible native video player must be pinned');
assert.equal(pkg.dependencies['@filmtar/native-player'],'file:./native-player','local external Intent bridge must be installed');
assert.match(native,/putExtra\("headers",\s*headerArray\)/,'MX Player headers array extra is required');
assert.match(native,/putExtra\("title",\s*title\)/,'external player title extra is required');
assert.match(native,/Intent\.EXTRA_TITLE/,'standard Android title extra is required');
assert.match(native,/putExtra\("http-headers",\s*headerArray\)/,'VLC-compatible HTTP header extra must be present');
console.log('Native playback contract checks passed.');

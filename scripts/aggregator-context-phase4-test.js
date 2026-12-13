'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSourcePageContext } = require('../src/matching/source-page');
const { rankStreams } = require('../src/matching');

const files = {
  filminvazio: fs.readFileSync(path.join(__dirname, '../src/scrapers/filminvazio.js'), 'utf8'),
  mesefilm: fs.readFileSync(path.join(__dirname, '../src/scrapers/mesefilm.js'), 'utf8'),
  hdmozi: fs.readFileSync(path.join(__dirname, '../src/scrapers/hdmozi.js'), 'utf8'),
  onlinefilmek: fs.readFileSync(path.join(__dirname, '../src/scrapers/onlinefilmek.js'), 'utf8'),
  sorozatoknet: fs.readFileSync(path.join(__dirname, '../src/scrapers/sorozatok_net.js'), 'utf8')
};
let passed = 0;
function testCase(name, fn) {
  try { fn(); passed++; console.log('OK:', name); }
  catch (error) { console.error('HIBA:', name, error); process.exitCode = 1; }
}
const meta = { type: 'series', hungarianTitle: 'A hivatal', englishTitle: 'The Office', season: 2, episode: 3 };
for (const sourceId of Object.keys(files)) {
  testCase(sourceId + ': eltérő embedcím/évad mellett a bizonyított gyűjtőoldali találat elfogadott és figyelmeztet', () => {
    const context = createSourcePageContext({
      sourceId, url: 'https://source.example/the-office-s02e03',
      title: 'The Office 2. évad 3. rész', meta, pageLoaded: true,
      titleMatched: true, season: 2, episode: 3,
      seasonMatched: true, episodeMatched: true
    });
    assert.equal(context.sourcePage.verified, true);
    const [stream] = rankStreams(meta, [{
      source: sourceId, name: sourceId, sourcePage: context.sourcePage,
      embed: { provider: 'embed', title: 'Másik videó 1. évad 3. rész' },
      title: 'The Office 2. évad 3. rész\nHU stream'
    }]);
    assert.ok(stream, 'the source-page match must keep the stream');
    assert.match(stream.title, /⚠️ Videócím eltér:/);
  });
}
testCase('Filminvázió: eredeti oldal cím, Videa context, nincs embed-title gate', () => {
  const s = files.filminvazio;
  assert.match(s, /createSourcePageContext/);
  assert.match(s, /return list\.slice\(0,8\);/);
  assert.match(s, /extractVideaStreams\(code,sourceContext\)/);
  assert.doesNotMatch(s, /matchesEpisode\(video\.videoTitle/);
  assert.doesNotMatch(s, /isTitleMatch\([^,\n]+,video\.videoTitle/);
});
testCase('MeseFilm: Videa/Inda context, embed-title gate nélkül, runtime szűrés megtartva', () => {
  const s = files.mesefilm;
  assert.match(s, /extractVideaStreams\(vm\[1\], sourceContext\)/);
  assert.match(s, /extractIndavideoStreams\(im\[1\], sourceContext\)/);
  assert.doesNotMatch(s, /vTitleMatches|iTitleMatches|matchesEpisode\(vData\.videoTitle/);
  assert.match(s, /isValidRuntime\(vData\.duration, meta\)/);
  assert.match(s, /isValidRuntime\(iData\.duration, meta\)/);
});
testCase('HDMozi: az adatlap címe külön marad az RPM és Videa embed címétől', () => {
  const s = files.hdmozi;
  assert.match(s, /createSourcePageContext/);
  assert.match(s, /extractVideaStreams\(vId, sourceContext\)/);
  assert.match(s, /extractRpmStream\(rpmId, sourceContext\)/);
  assert.match(s, /embed: vs\.embed/);
  assert.match(s, /embed: s\.embed/);
});
testCase('OnlineFilmek: postTitle/oldalmeta átmegy a DooPlayer AJAX és hosterfeloldás felé', () => {
  const s = files.onlinefilmek;
  assert.match(s, /resolveDooPlayPlayer\(m\[2\], m\[3\], m\[1\], targetUrl, sourceContext\)/);
  assert.match(s, /resolveAnyEmbed\(embedUrl, sourceContext\)/);
  assert.match(s, /sourcePage: stream\.sourcePage/);
});
testCase('Sorozatok.net: targetEpTitle és epizód-bizonyíték átmegy a közös hosterfeloldón', () => {
  const s = files.sorozatoknet;
  assert.match(s, /title: targetEpTitle/);
  assert.match(s, /resolveHosterStream\(loc, sourceContext\)/);
  assert.match(s, /resolveAnyEmbed\(url, context\)/);
  assert.match(s, /seasonMatched, episodeMatched/);
});
console.log('\n4. fázis aggregátor-kontraktus tesztek: ' + passed + '/10 sikeres');

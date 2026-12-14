const assert = require('node:assert/strict');
const { getSearchTitleVariants } = require('../src/utils/search-terms');
const { scoreFilmezekItem } = require('../src/scrapers/filmezek');
const { titleMatches, extractDbMoviesSourceHashes, findBestDooPlayItem } = require('../src/scrapers/onlinefilmek');
const { matches: matchesMozigo } = require('../src/scrapers/mozigo24');
const { scoreMatch } = require('../src/matching/score');
const { rankStreams } = require('../src/matching');
const { titleMatches: titleMatchesFilmi } = require('../src/scrapers/filmi');

const meta = { type: 'movie', imdbId: 'tt0133093', hungarianTitle: 'Mátrix', englishTitle: 'The Matrix', year: '1999', runtimeMinutes: 136 };
assert.deepEqual(getSearchTitleVariants(meta), ['Mátrix', 'Matrix', 'The Matrix']);
assert.ok(scoreFilmezekItem({ MovieTitle: 'Mátrix', MovieCover: 'matrix-1999.png', type: 'online-filmek' }, meta) > 0);
assert.equal(scoreFilmezekItem({ MovieTitle: 'Mátrix - Forradalmak', MovieCover: 'matrix-forradalmak-2003.png', type: 'online-filmek' }, meta), null);
assert.equal(scoreFilmezekItem({ MovieTitle: 'A Glitch in the Matrix', MovieCover: 'tt9847360.jpg', type: 'online-filmek' }, meta), null);
assert.equal(titleMatchesFilmi('Mátrix', meta), true);
assert.equal(titleMatchesFilmi('Mátrix: Feltámadások', meta), false);
assert.ok(scoreMatch(meta, { source: 'videa', yearVerified: true, title: 'Matrix 1. beepulsz a rendszerbe 1999 hbo vhs hun' }).score >= 65);
assert.ok(scoreMatch(meta, { source: 'videa', yearVerified: false, title: 'Matrix 1. beepulsz a rendszerbe 1999 hbo vhs hun' }).score < 65);
const verifiedPage = { url: 'https://videa.hu/player?v=abc', title: 'The Matrix', year: 1999, verified: true, verification: { pageLoaded: true, titleMatched: true, yearMatched: true } };
const sameTitleUpload = rankStreams(meta, [{ source: 'videa', yearVerified: true, title: 'Matrix 1. beepulsz a rendszerbe 1999', name: 'Videa', url: 'https://cdn.test/matrix.mp4', sourcePage: verifiedPage, embed: { title: 'Matrix 1. beepulsz a rendszerbe 1999' } }]);
assert.equal(sameTitleUpload.length, 1);
assert.deepEqual(sameTitleUpload[0].matchDetails.warnings, []);
const wrongEmbedUpload = rankStreams(meta, [{ source: 'videa', yearVerified: true, title: 'The Matrix', name: 'Videa', url: 'https://cdn.test/wrong.mp4', sourcePage: verifiedPage, embed: { title: 'A Completely Different Film 1999' } }]);
assert.equal(wrongEmbedUpload.length, 1);
assert.ok(wrongEmbedUpload[0].matchDetails.warnings.length > 0);

assert.equal(matchesMozigo({ name: 'Mátrix', release_date: '1999-03-31' }, meta), true);
assert.equal(matchesMozigo({ name: 'Mátrix - Feltámadások', release_date: '2021-12-16' }, meta), false);
const sourceHtml = '<a class="esd-item" data-hash="12f3d70030400381">Server A</a><a class="esd-item" data-hash="e6a1aa2b64c2704a">Server B</a>';
assert.deepEqual(extractDbMoviesSourceHashes(sourceHtml), ['12f3d70030400381', 'e6a1aa2b64c2704a']);
const posts = {
  10262: { type: 'dbmvs-movies', title: 'Mátrix', permalink: 'https://example.test/movies/10262-matrix/', extra: { date: '1999-03-31' } },
  10413: { type: 'dbmvs-movies', title: 'Mátrix - Feltámadások', permalink: 'https://example.test/movies/10413-matrix-feltamadasok/', extra: { date: '2021-12-16' } }
};
assert.equal(findBestDooPlayItem(posts, meta).title, 'Mátrix');
console.log('Matrix search regression tests passed');

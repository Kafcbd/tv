const assert = require('assert');
const { selectCandidate, selectEpisodeCandidate, validRequest } = require('../src/selector');

const movie = (titles, year) => ({ type: 'movie', titles, year });
const cand = (id, titles, year, type='movie', season, episode) => ({ id, titles, year, type, season, episode });

assert.strictEqual(validRequest(movie(['Dűne'], 2021)), true);
assert.strictEqual(selectCandidate(movie(['Dűne'], 2021), [cand('a', ['Dune'], 2021)]).accepted.id, 'a');
assert.strictEqual(selectCandidate(movie(['Dűne'], 2021), [cand('a', ['Dűne'], 1984)]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('a', ['Teszt Film 2'], 2022)]).accepted, null);
assert.strictEqual(selectCandidate({ type: 'series', titles: ['Fargo'], year: 2014, season: 1, episode: 1 }, [cand('a', ['Fargo'], 1996, 'movie')]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('a', ['Teszt Film'], 2022), cand('b', ['Teszt Film'], 2022)]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('', ['Teszt Film'], 2022)]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('a', ['Teszt Film'], null)]).accepted, null);
assert.strictEqual(selectCandidate({ type: 'movie', titles: [], year: 2022 }, [cand('a', ['Teszt'], 2022)]).error, 'invalid-request');

const show = cand('show-1', ['Teszt Sorozat'], 2020, 'series');
const showSelection = selectCandidate({ type: 'series', titles: ['Teszt Sorozat'], year: 2020, season: 2, episode: 5 }, [show]);
assert.strictEqual(showSelection.accepted.id, 'show-1', 'show selection must not require episode metadata');
const epRequest = { season: 2, episode: 5 };
assert.strictEqual(selectEpisodeCandidate(epRequest, show, [
  { id: 's02e05', season: 2, episode: 5 },
  { id: 's02e06', season: 2, episode: 6 }
]).accepted.id, 's02e05');
assert.strictEqual(selectEpisodeCandidate(epRequest, show, [
  { id: 's02e06', season: 2, episode: 6 }
]).accepted, null);
assert.strictEqual(selectEpisodeCandidate(epRequest, show, [
  { id: 'a', season: 2, episode: 5 },
  { id: 'b', season: 2, episode: 5 }
]).accepted, null);

console.log('selector tests passed');

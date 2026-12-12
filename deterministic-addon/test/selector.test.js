const assert = require('assert');
const { selectCandidate, validRequest } = require('../src/selector');

const movie = (titles, year) => ({ type: 'movie', titles, year });
const cand = (id, titles, year, type='movie', season, episode) => ({ id, titles, year, type, season, episode });

assert.strictEqual(validRequest(movie(['Dűne'], 2021)), true);
assert.strictEqual(selectCandidate(movie(['Dűne'], 2021), [cand('a', ['Dune'], 2021)]).accepted.id, 'a');
assert.strictEqual(selectCandidate(movie(['Dűne'], 2021), [cand('a', ['Dűne'], 1984)]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('a', ['Teszt Film 2'], 2022)]).accepted, null);
assert.strictEqual(selectCandidate({ type: 'series', titles: ['Fargo'], year: 2014, season: 1, episode: 1 }, [cand('a', ['Fargo'], 1996, 'movie')]).accepted, null);
assert.strictEqual(selectCandidate({ type: 'series', titles: ['Teszt'], year: 2020, season: 2, episode: 5 }, [cand('a', ['Teszt'], 2020, 'series', 2, 6)]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('a', ['Teszt Film'], 2022), cand('b', ['Teszt Film'], 2022)]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('', ['Teszt Film'], 2022)]).accepted, null);
assert.strictEqual(selectCandidate(movie(['Teszt Film'], 2022), [cand('a', ['Teszt Film'], null)]).accepted, null);
assert.strictEqual(selectCandidate({ type: 'movie', titles: ['Teszt'], year: 2022 }, [cand('a', ['Teszt'], 2022, 'series')]).accepted, null);
assert.strictEqual(selectCandidate({ type: 'series', titles: ['Teszt'], year: 2022, season: 1, episode: 1 }, [cand('a', ['Teszt'], 2022, 'series', 1, 2)]).accepted, null);
assert.strictEqual(selectCandidate({ type: 'series', titles: ['Teszt'], year: 2022, season: 1, episode: 1 }, [cand('a', ['Teszt'], 2022, 'series', 1, 1)]).accepted.id, 'a');
assert.strictEqual(selectCandidate({ type: 'movie', titles: [], year: 2022 }, [cand('a', ['Teszt'], 2022)]).error, 'invalid-request');
assert.strictEqual(selectCandidate({ type: 'movie', titles: ['Teszt'], year: null }, [cand('a', ['Teszt'], 2022)]).error, 'invalid-request');

console.log('selector tests passed');

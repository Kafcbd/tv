'use strict';
const assert = require('node:assert/strict');
const { solvePow, gr, wr, yr } = require('../src/utils/byse_pow');
(async () => {
  assert.equal(await solvePow('unit-test', 0), '0');
  const solution = await solvePow('unit-test', 1, 5000);
  assert.notEqual(solution, null, 'difficulty-1 PoW should solve within 5 seconds');
  assert.ok(wr(gr(yr('unit-test:' + solution))) >= 1, 'solution must satisfy the requested difficulty');
  console.log('Byse PoW unit test passed:', solution);
})().catch(error => { console.error(error); process.exitCode = 1; });

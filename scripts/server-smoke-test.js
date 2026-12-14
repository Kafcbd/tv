'use strict';

// Exercise the exact Vercel function entrypoint, not only server.js in isolation.
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.VERCEL = '1';
process.env.VERCEL_ENV = 'preview';
process.env.VERCEL_URL = 'tv-git-merge-optimized-magyar-addon-kafcbd.vercel.app';

async function main() {
  // Loading api/index.js also loads server.js, src/addon.js and their eager
  // dependency graph. Any missing module or top-level initialization error
  // fails this test before the HTTP checks begin.
  const app = require('../api/index');
  assert.equal(typeof app, 'function', 'Vercel entrypoint must export an Express app');

  // Explicit contracts for the modules involved in the shared NetMozi/OK.ru
  // and matching path. Destructuring an absent export otherwise fails silently.
  const netmozi = require('../src/scrapers/netmozi');
  const filmezek = require('../src/scrapers/filmezek');
  const okru = require('../src/utils/okru');
  const hosters = require('../src/utils/hosters');
  const sourcePage = require('../src/matching/source-page');
  const score = require('../src/matching/score');
  const matching = require('../src/matching');

  for (const [label, value] of [
    ['netmozi.scrapeNetMozi', netmozi.scrapeNetMozi],
    ['netmozi.buildNetMoziSourcePageContext', netmozi.buildNetMoziSourcePageContext],
    ['filmezek.extractOkRuStreams', filmezek.extractOkRuStreams],
    ['okru.extractOkRuStreams', okru.extractOkRuStreams],ֻǱ˞
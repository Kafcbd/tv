const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ALL_SCRAPERS, parseConfig } = require('../src/addon');
const { getSourceRegistry } = require('../packages/filmtar-core');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const vodBlock = html.match(/<div class="clean-list" id="sourcesGrid">([\s\S]*?)<\/div>/);
assert.ok(vodBlock, 'Configurator VOD source grid must exist');

const checkboxIds = [...vodBlock[1].matchAll(/<input[^>]*type="checkbox"[^>]*value="([^"]+)"/g)]
  .map(match => match[1]);
const declaredIdsBlock = html.match(/const ALL_VOD_SOURCE_IDS = \[([\s\S]*?)\];/);
assert.ok(declaredIdsBlock, 'ALL_VOD_SOURCE_IDS must exist');
const declaredIds = [...declaredIdsBlock[1].matchAll(/'([^']+)'/g)].map(match => match[1]);

const liveOnlyIds = new Set(['onlinestream', 'onlinestream_local']);
const expectedVodIds = ALL_SCRAPERS
  .map(scraper => scraper.id)
  .filter(id => !liveOnlyIds.has(id))
  .sort();

assert.deepEqual([...checkboxIds].sort(), expectedVodIds,
  'Configurator VOD checkboxes must cover every registered VOD scraper exactly once');
assert.deepEqual([...declaredIds].sort(), expectedVodIds,
  'ALL_VOD_SOURCE_IDS must match the registered VOD scraper IDs exactly');
assert.deepEqual(getSourceRegistry().map(source => source.id).sort(), expectedVodIds,
  'Shared FilmTár core source selector must match all 18 backend VOD sources');
assert.deepEqual(getSourceRegistry().find(source => source.id === 'filmi').types, ['movie']);
assert.deepEqual(getSourceRegistry().find(source => source.id === 'mozigo24').types, ['movie']);
assert.equal(new Set(checkboxIds).size, checkboxIds.length,
  'Configurator VOD source IDs must not contain duplicates');

const configSlug = Buffer.from(JSON.stringify({ sources: expectedVodIds }), 'utf8').toString('base64url');
assert.deepEqual([...parseConfig(configSlug).sources].sort(), expectedVodIds,
  'Base64url configurator config must preserve every selected VOD source');
assert.deepEqual([...parseConfig(null, { sources: expectedVodIds.join(',') }).sources].sort(), expectedVodIds,
  'Query-string config must preserve every selected VOD source');

const scraperDir = path.join(__dirname, '..', 'src', 'scrapers');
for (const id of expectedVodIds) {
  const filename = id === 'filmvilag2' ? 'filmvilag.js'
    : id === 'sorozatoknet' ? 'sorozatok_net.js'
    : id === 'sorozatcc' ? 'sorozat_cc.js'
    : id === 'onianime' ? 'onianime.js'
    : id === 'mediaklikk' ? 'mediaklikk.js'
    : id === 'jobbmintatv' ? 'jobbmintatv.js'
    : id === 'mesefilm' ? 'mesefilm.js'
    : id === 'onlinefilmek' ? 'onlinefilmek.js'
    : id === 'filminvazio' ? 'filminvazio.js'
    : id === 'videakid' ? 'videakid.js'
    : id + '.js';
  const source = fs.readFileSync(path.join(scraperDir, filename), 'utf8');
  assert.match(source, /sourcePage|SourcePageContext/,
    id + ' must carry source-page provenance into resolver/matching context');
}

console.log('Scraper registry test passed: ' + expectedVodIds.length + ' VOD sources are registered, configurable, and context-aware.');

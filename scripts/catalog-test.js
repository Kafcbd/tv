const assert = require('node:assert/strict');
const { getTmdbGenreId, getEnabledManifestCatalogs } = require('../src/catalogs');
for (const [type, name, id] of [
  ['movie','Akció',28],['movie','Action',28],['movie','Sci-Fi',878],
  ['movie','Science Fiction',878],['movie','Thriller',53],['movie','Vígjáték',35],
  ['series','Akció',10759],['series','Sci-Fi',10765],['series','Thriller',80],
  ['series','Vígjáték',35],['series','Dráma',18],['movie','Horror',27]
]) assert.equal(getTmdbGenreId(type,name),id, `${type} ${name}`);
const catalogs = getEnabledManifestCatalogs();
const searchable = catalogs.filter(c => c.extra?.some(e => e.name === 'search'));
assert.equal(searchable.length,1);
assert.equal(searchable[0].id,'hu-unified-search');
assert.equal(searchable[0].extra.find(e => e.name === 'search').isRequired,true);
assert.ok(catalogs.filter(c=>c.id!=='hu-unified-search').every(c=>!c.extra.some(e=>e.name==='search')));
console.log('Catalog tests passed');

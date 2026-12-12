const assert = require('assert');
const { runSource } = require('../src/pipeline');
(async () => {
  const demo = {
    id: 'demo-lawful-source',
    async search() { return [{ id:'a', titles:['Teszt Film'], year:2022, type:'movie' }, { id:'b', titles:['Teszt Film'], year:2021, type:'movie' }]; },
    async episodes() { return []; },
    async sources(candidate) { return [{ title:'Demo', detailId:candidate.id }]; }
  };
  const ok = await runSource(demo, { type:'movie', titles:['Teszt Film'], year:2022 });
  assert.strictEqual(ok.streams.length, 1);
  const no = await runSource(demo, { type:'movie', titles:['Teszt Film'], year:2020 });
  assert.strictEqual(no.streams.length, 0);
  console.log('pipeline tests passed');
})();

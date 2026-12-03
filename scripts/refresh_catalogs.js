#!/usr/bin/env node
/**
 * Dinamikus katalógus snapshot frissítése.
 *
 * Miért kell: Vercel/serverless alatt nincs hosszú életű folyamat, ezért a
 * TMDB-ből épített listákat lemezre írjuk, és a szerver hideg indulásnál
 * ezt a snapshotot olvassa. Így a kliens gyors választ kap, a TMDB-t pedig
 * naponta egyszer terheljük.
 *
 * Futtatás:
 *   node scripts/refresh_catalogs.js
 *
 * Cron / GitHub Actions (naponta 04:00 UTC):
 *   0 4 * * * cd /app && node scripts/refresh_catalogs.js >> logs/catalog-refresh.log 2>&1
 */

const { refreshAll, SHELVES } = require('../src/catalogs/dynamic');

(async () => {
  const started = Date.now();
  const result = await refreshAll();

  let total = 0;
  for (const [shelfId, items] of Object.entries(result.shelves)) {
    total += items.length;
    const flag = items.length === 0 ? '  << ÜRES' : '';
    console.log(`${shelfId.padEnd(20)} ${String(items.length).padStart(4)} elem${flag}`);
  }

  console.log(`\nÖsszesen ${total} elem, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  console.log(`Snapshot: src/data/dynamic_catalogs.json (${result.generatedAt})`);

  const empty = Object.entries(result.shelves).filter(([, items]) => items.length === 0);
  if (empty.length === Object.keys(SHELVES).length) {
    console.error('Minden réteg üres – valószínűleg TMDB hiba vagy hiányzó API kulcs.');
    process.exit(1);
  }
})();

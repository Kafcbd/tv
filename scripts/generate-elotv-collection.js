#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const BASE_URL = 'https://tv-git-merge-optimized-magyar-addon-kafcbd.vercel.app';
const CATALOGS = [
  ['hu-live-orszagos', '🔴 Élő TV: Országos & Kereskedelmi', 'movie'],
  ['hu-live-film', '🎬 Élő TV: Film & Sorozat', 'movie'],
  ['hu-live-doksi', '🌍 Élő TV: Ismeretterjesztő & Doksi', 'movie'],
  ['hu-live-sport', '⚽ Élő TV: Sport, Zene & Életmód', 'movie'],
  ['hu-live-gyerek', '🧸 Élő TV: Rajzfilm & Gyerek', 'movie'],
  ['hu-live-helyi', '📍 Élő TV: Helyi & Városi TV-k', 'movie'],
  ['hu-mediaklikk-classics', '🏛️ MédiaKlikk Klasszikusok (MTVA)', 'series']
];

const collection = CATALOGS.map(([id, name, type]) => ({
  id,
  name,
  type,
  coverImageUrl: `${BASE_URL}/elotv/${id}.png`
}));

const output = path.join(__dirname, '..', 'elotv-collection.json');
fs.writeFileSync(output, `${JSON.stringify(collection, null, 2)}\\n`, 'utf8');
console.log(`Elkészült: ${output} (${collection.length} katalógus)`);

const fs = require('node:fs');
const path = require('node:path');
const { scrapeSorozatCC } = require('../src/scrapers/sorozat_cc');

(async () => {
  const results = [];
  for (let episode = 1; episode <= 16; episode++) {
    const meta = {
      type: 'series',
      hungarianTitle: 'A visszatérők',
      englishTitle: 'The 100',
      searchTitles: ['A visszatérők', 'The 100'],
      year: '2014',
      season: 3,
      episode
    };
    try {
      const streams = await scrapeSorozatCC(meta);
      const vk = streams.filter(stream => stream.source === 'sorozatcc-vk');
      const other = streams.filter(stream => stream.source !== 'sorozatcc-vk');
      const vkDebug = (globalThis.__sorozatResolverDebug || []).slice(-1)[0] || null;
      const row = {
        episode,
        totalStreams: streams.length,
        vkCount: vk.length,
        vkQualities: vk.map(stream => stream.quality),
        otherSources: [...new Set(other.map(stream => stream.source || 'unknown'))],
        vkDiagnostic: vkDebug ? {
          status: vkDebug.status || 0,
          bodyLength: vkDebug.bodyLength || 0,
          htmlCandidateCount: vkDebug.htmlCandidateCount || 0,
          apiStatus: vkDebug.apiStatus || 0,
          apiBodyLength: vkDebug.apiBodyLength || 0,
          apiCandidateCount: vkDebug.apiCandidateCount || 0,
          candidateCount: vkDebug.candidateCount || 0,
          reason: vkDebug.reason || ''
        } : null
      };
      results.push(row);
      console.log('[VK-SEASON-TEST]', JSON.stringify(row));
    } catch (error) {
      const row = { episode, error: String(error?.message || error) };
      results.push(row);
      console.log('[VK-SEASON-TEST]', JSON.stringify(row));
    }
  }
  const found = results.filter(row => row.vkCount > 0).length;
  const total = results.reduce((sum, row) => sum + (row.vkCount || 0), 0);
  const report = {
    series: 'A visszatérők',
    season: 3,
    episodesChecked: results.length,
    episodesWithVk: found,
    totalVkStreams: total,
    results
  };
  console.log('[VK-SEASON-SUMMARY]', JSON.stringify(report));
  fs.mkdirSync(path.join(process.cwd(), 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'artifacts', 'sorozatcc-vk-season3.json'), JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = results.map(row => `| ${row.episode} | ${row.vkCount || 0} | ${row.vkDiagnostic?.apiStatus || 0} | ${row.vkDiagnostic?.apiCandidateCount || 0} | ${row.vkDiagnostic?.reason || row.error || ''} |`).join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n## Sorozat.cc VK – A visszatérők S03\n\n- Ellenőrzött epizódok: ${report.episodesChecked}\n- VK-streamet adó epizódok: ${found}\n- VK-stream-ek: ${total}\n\n| Epizód | VK stream | API HTTP | API találat | Hiba / állapot |\n|---:|---:|---:|---:|---|\n${rows}\n`);
  }
})().catch(error => {
  console.error('[VK-SEASON-FATAL]', error);
  process.exitCode = 1;
});

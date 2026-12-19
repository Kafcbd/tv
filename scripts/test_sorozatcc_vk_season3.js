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
      const row = {
        episode,
        totalStreams: streams.length,
        vkCount: vk.length,
        vkQualities: vk.map(stream => stream.quality),
        otherSources: [...new Set(other.map(stream => stream.source || 'unknown'))]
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
  console.log('[VK-SEASON-SUMMARY]', JSON.stringify({
    series: 'A visszatérők',
    season: 3,
    episodesChecked: results.length,
    episodesWithVk: found,
    totalVkStreams: total,
    results
  }));
})().catch(error => {
  console.error('[VK-SEASON-FATAL]', error);
  process.exitCode = 1;
});

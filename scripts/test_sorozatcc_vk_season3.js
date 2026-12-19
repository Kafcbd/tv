const fs = require('node:fs');
const path = require('node:path');
const { scrapeSorozatCC, getLastSorozatCcDebug } = require('../src/scrapers/sorozat_cc');
const { cfRequest } = require('../src/utils/http');

(async () => {
  const results = [];
  // Focused regression probe: episode 4 is the known DASH_SEP reference case.
  for (const episode of [4]) {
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
      const scrapeDebug = getLastSorozatCcDebug?.() || null;
      const vkDiagnostics = Array.isArray(scrapeDebug?.vkDiagnostics) ? scrapeDebug.vkDiagnostics : [];
      const vkProbes = [];
      for (const [streamIndex, stream] of vk.entries()) {
        const playbackHeaders = stream.behaviorHints?.proxyHeaders?.request || {};
        const profiles = [{
          variant: 'nuvio_headers_range',
          headers: { ...playbackHeaders, Range: 'bytes=0-1', Accept: '*/*' }
        }];
        // One control episode distinguishes a Range-specific rejection from a
        // bad Referer. The main probe always mirrors the headers emitted for Nuvio.
        if (episode === 1 && streamIndex === 0) {
          profiles.push(
            { variant: 'nuvio_headers_no_range', headers: { ...playbackHeaders, Accept: '*/*' } },
            { variant: 'nuvio_headers_origin_range', headers: { ...playbackHeaders, Origin: 'https://vk.com', Range: 'bytes=0-1', Accept: '*/*' } },
            { variant: 'vk_root_referer_range', headers: { ...playbackHeaders, Referer: 'https://vk.com/', Origin: 'https://vk.com', Range: 'bytes=0-1', Accept: '*/*' } }
          );
        }
        for (const profile of profiles) {
          let probe = null;
          try {
            const response = await cfRequest(stream.url, { timeoutMs: 10000, headers: profile.headers });
            let finalHost = '';
            try { finalHost = new URL(response?.finalUrl || stream.url).hostname.toLowerCase(); } catch {}
            const body = String(response?.text || '');
            const parsedUrl = new URL(stream.url);
            probe = {
              variant: profile.variant,
              status: response?.status || 0,
              finalHost,
              contentType: response?.headers?.['content-type'] || '',
              contentRange: response?.headers?.['content-range'] || '',
              contentLength: response?.headers?.['content-length'] || '',
              server: response?.headers?.server || '',
              bodyPreview: body.slice(0, 160).replace(/https?:\/\/\S+/g, '[url]'),
              requestRefererHost: (() => { try { return new URL(profile.headers.Referer || '').hostname; } catch { return ''; } })(),
              urlPath: parsedUrl.pathname.slice(0, 180),
              urlQueryKeys: [...parsedUrl.searchParams.keys()],
              reachable: [200, 206].includes(Number(response?.status || 0))
            };
          } catch (error) {
            probe = { variant: profile.variant, status: 0, reachable: false, error: String(error?.message || error) };
          }
          vkProbes.push(probe);
        }
      }
      const vkDebug = vkDiagnostics[vkDiagnostics.length - 1] || null;
      const row = {
        episode,
        totalStreams: streams.length,
        vkCount: vk.length,
        vkQualities: vk.map(stream => stream.quality),
        vkFormats: vk.map(stream => stream.embed?.format || ''),
        vkStreamHosts: vk.map(stream => { try { return new URL(stream.url).hostname.toLowerCase(); } catch { return ''; } }),
        vkPlaybackHeaders: vk.map(stream => {
          const headers = stream.behaviorHints?.proxyHeaders?.request || {};
          return { hasReferer: Boolean(headers.Referer), hasOrigin: Boolean(headers.Origin), hasUserAgent: Boolean(headers['User-Agent']) };
        }),
        vkProbes,
        vkPlayableCount: vkProbes.filter(probe => probe.reachable).length,
        otherSources: [...new Set(other.map(stream => stream.source || 'unknown'))],
        vkDiagnostic: vkDebug ? {
          status: vkDebug.status || 0,
          bodyLength: vkDebug.bodyLength || 0,
          htmlCandidateCount: vkDebug.htmlCandidateCount || 0,
          apiStatus: vkDebug.apiStatus || 0,
          apiBodyLength: vkDebug.apiBodyLength || 0,
          apiCandidateCount: vkDebug.apiCandidateCount || 0,
          candidateCount: vkDebug.candidateCount || 0,
          selectedHost: vkDebug.selectedHost || '',
          selectedFormat: vkDebug.selectedFormat || '',
          selectedHeight: vkDebug.selectedHeight || 0,
          selectedPath: vkDebug.selectedPath || '',
          selectedQueryKeys: vkDebug.selectedQueryKeys || [],
          finalHost: vkDebug.finalHost || '',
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
  const playableEpisodes = results.filter(row => (row.vkPlayableCount || 0) > 0).length;
  const totalPlayable = results.reduce((sum, row) => sum + (row.vkPlayableCount || 0), 0);
  const report = {
    series: 'A visszatérők',
    season: 3,
    episodesChecked: results.length,
    episodesWithVk: found,
    totalVkStreams: total,
    episodesWithReachableVkMedia: playableEpisodes,
    reachableVkStreams: totalPlayable,
    results
  };
  console.log('[VK-SEASON-SUMMARY]', JSON.stringify(report));
  fs.mkdirSync(path.join(process.cwd(), 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'artifacts', 'sorozatcc-vk-season3.json'), JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = results.map(row => `| ${row.episode} | ${row.vkCount || 0} | ${row.vkPlayableCount || 0} | ${(row.vkStreamHosts || []).join(', ')} | ${(row.vkProbes || []).map(p => p.status).join(', ')} | ${row.vkDiagnostic?.reason || row.error || ''} |`).join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n## Sorozat.cc VK – A visszatérők S03\n\n- Ellenőrzött epizódok: ${report.episodesChecked}\n- VK-streamet adó epizódok: ${found}\n- Elérhető média-URL-t adó epizódok (HTTP 200/206): ${playableEpisodes}\n- Elérhető VK média-URL-ek: ${totalPlayable}\n\n| Epizód | VK stream | Elérhető | CDN host | HTTP | Resolver hiba |\n|---:|---:|---:|---|---:|---|\n${rows}\n`);
  }
})().catch(error => {
  console.error('[VK-SEASON-FATAL]', error);
  process.exitCode = 1;
});

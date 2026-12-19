const fs = require('node:fs');
const path = require('node:path');
const { scrapeSorozatCC, getLastSorozatCcDebug } = require('../src/scrapers/sorozat_cc');

function decodeXml(value) {
  return String(value || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function parseAttributes(source) {
  const attrs = {};
  for (const match of String(source || '').matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*(["'])(.*?)\2/g)) {
    attrs[match[1]] = decodeXml(match[3]);
  }
  return attrs;
}

function parseDashManifest(xml) {
  const source = String(xml || '');
  const mpdMatch = source.match(/<(?:[\w.-]+:)?MPD\b([^>]*)>/i);
  if (!mpdMatch) return { isMpd: false, audioAdaptationSets: [], contentComponents: [], preselections: [], languages: [] };
  const mpd = parseAttributes(mpdMatch[1]);
  const audioAdaptationSets = [];
  const contentComponents = [];
  const preselections = [];
  const adaptationRegex = /<(?:[\w.-]+:)?AdaptationSet\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?AdaptationSet\s*>/gi;
  for (const match of source.matchAll(adaptationRegex)) {
    const attrs = parseAttributes(match[1]);
    const body = match[2] || '';
    const reps = [...body.matchAll(/<(?:[\w.-]+:)?Representation\b([^>]*?)(?:\/?>)/gi)]
      .map(item => parseAttributes(item[1]));
    const codecs = [...new Set([attrs.codecs, ...reps.map(item => item.codecs)].filter(Boolean))];
    const mimeType = attrs.mimeType || reps.map(item => item.mimeType).find(Boolean) || '';
    const contentType = attrs.contentType || (/^audio\//i.test(mimeType) ? 'audio' : /^video\//i.test(mimeType) ? 'video' : '');
    const isAudio = contentType.toLowerCase() === 'audio' || /^audio\//i.test(mimeType) ||
      codecs.some(codec => /^(?:mp4a|ac-3|ec-3|opus|vorbis|flac)/i.test(codec));
    if (!isAudio) continue;
    const labelMatch = body.match(/<(?:[\w.-]+:)?Label\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?Label\s*>/i);
    const roleMatch = body.match(/<(?:[\w.-]+:)?Role\b([^>]*)\/?>/i);
    const role = roleMatch ? parseAttributes(roleMatch[1]) : {};
    audioAdaptationSets.push({
      id: attrs.id || '',
      lang: attrs.lang || attrs['xml:lang'] || '',
      label: labelMatch ? decodeXml(labelMatch[1].replace(/<[^>]+>/g, '').trim()) : '',
      role: role.value || '',
      mimeType,
      codecs,
      representationCount: reps.length,
      representations: reps.map(rep => ({
        id: rep.id || '',
        lang: rep.lang || rep['xml:lang'] || '',
        mimeType: rep.mimeType || '',
        codecs: rep.codecs || '',
        bandwidth: rep.bandwidth || ''
      }))
    });
  }
  const componentRegex = /<(?:[\w.-]+:)?ContentComponent\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?ContentComponent\s*>)/gi;
  for (const match of source.matchAll(componentRegex)) {
    const attrs = parseAttributes(match[1]);
    if (String(attrs.contentType || '').toLowerCase() === 'audio') {
      contentComponents.push({
        id: attrs.id || '',
        lang: attrs.lang || attrs['xml:lang'] || '',
        contentType: attrs.contentType || ''
      });
    }
  }
  const preselectionRegex = /<(?:[\w.-]+:)?Preselection\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?Preselection\s*>)/gi;
  for (const match of source.matchAll(preselectionRegex)) {
    const attrs = parseAttributes(match[1]);
    const body = match[2] || '';
    const labelMatch = body.match(/<(?:[\w.-]+:)?Label\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?Label\s*>/i);
    const roleMatch = body.match(/<(?:[\w.-]+:)?Role\b([^>]*)\/?>/i);
    const role = roleMatch ? parseAttributes(roleMatch[1]) : {};
    preselections.push({
      id: attrs.id || '',
      lang: attrs.lang || attrs['xml:lang'] || '',
      label: labelMatch ? decodeXml(labelMatch[1].replace(/<[^>]+>/g, '').trim()) : '',
      role: role.value || '',
      codecs: attrs.codecs || '',
      preselectionComponents: attrs.preselectionComponents || ''
    });
  }
  const languages = [...new Set([
    ...audioAdaptationSets.map(item => item.lang),
    ...audioAdaptationSets.flatMap(item => item.representations.map(rep => rep.lang)),
    ...contentComponents.map(item => item.lang),
    ...preselections.map(item => item.lang)
  ].filter(Boolean))];
  return {
    isMpd: true,
    mpdType: mpd.type || 'static',
    profiles: mpd.profiles || '',
    audioAdaptationSets,
    contentComponents,
    preselections,
    languages
  };
}

async function probeDashManifest(stream) {
  const requestHeaders = stream.behaviorHints?.proxyHeaders?.request || {};
  const headers = {
    ...requestHeaders,
    Accept: 'application/dash+xml,application/xml,text/xml,*/*;q=0.8',
    'Accept-Language': 'hu-HU,hu;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept-Encoding': 'identity'
  };
  let result = {
    requestedHost: '',
    requestedPath: '',
    queryKeys: [],
    status: 0,
    finalHost: '',
    contentType: '',
    bodyBytes: 0,
    isMpd: false,
    audioAdaptationSets: [],
    languages: [],
    error: ''
  };
  try {
    const requested = new URL(stream.url);
    result.requestedHost = requested.hostname.toLowerCase();
    result.requestedPath = requested.pathname;
    result.queryKeys = [...requested.searchParams.keys()];
    const response = await fetch(stream.url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(18000)
    });
    const body = await response.text();
    let finalHost = '';
    try { finalHost = new URL(response.url || stream.url).hostname.toLowerCase(); } catch {}
    result = {
      ...result,
      status: response.status,
      finalHost,
      contentType: response.headers.get('content-type') || '',
      bodyBytes: Buffer.byteLength(body),
      ...parseDashManifest(body),
      bodyPrefix: body.slice(0, 100).replace(/[\r\n\t]+/g, ' ').replace(/https?:\/\/\S+/g, '[url]')
    };
    if (!response.ok) result.error = 'HTTP_' + response.status;
    else if (!result.isMpd) result.error = 'response_is_not_mpd';
  } catch (error) {
    result.error = String(error?.message || error).slice(0, 240);
  }
  return result;
}

(async () => {
  const results = [];
  // Episode 4 is the known DASH_SEP reference case and is the user's proven
  // VK CDN host. The request and MPD report deliberately omit signed URL values.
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
      const scrapeDebug = getLastSorozatCcDebug?.() || null;
      const vkDiagnostics = Array.isArray(scrapeDebug?.vkDiagnostics) ? scrapeDebug.vkDiagnostics : [];
      const manifestProbes = [];
      for (const stream of vk) {
        manifestProbes.push(await probeDashManifest(stream));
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
        manifestProbes,
        otherSources: [...new Set(streams.filter(stream => stream.source !== 'sorozatcc-vk').map(stream => stream.source || 'unknown'))],
        vkDiagnostic: vkDebug ? {
          status: vkDebug.status || 0,
          apiStatus: vkDebug.apiStatus || 0,
          apiCandidateCount: vkDebug.apiCandidateCount || 0,
          candidateCount: vkDebug.candidateCount || 0,
          selectedHost: vkDebug.selectedHost || '',
          selectedFormat: vkDebug.selectedFormat || '',
          selectedHeight: vkDebug.selectedHeight || 0,
          selectedPath: vkDebug.selectedPath || '',
          selectedQueryKeys: vkDebug.selectedQueryKeys || [],
          apiAudioMetadata: vkDebug.apiAudioMetadata || null,
          pageAudioMetadata: vkDebug.pageAudioMetadata || null,
          videoGetEmbed: vkDebug.videoGetEmbed || null,
          playerScriptInspection: vkDebug.playerScriptInspection ? {
            discoveredCount: vkDebug.playerScriptInspection.discoveredCount || 0,
            inspected: (vkDebug.playerScriptInspection.inspected || []).map(script => ({
              host: script.host || '',
              path: script.path || '',
              status: script.status || 0,
              bodyLength: script.bodyLength || 0,
              keywordCounts: script.keywordCounts || {},
              targetedFindings: (script.targetedFindings || []).slice(0, 48),
              requestContexts: (script.requestContexts || []).slice(0, 24),
              symbolContexts: (script.symbolContexts || []).slice(0, 40),
              audioContexts: (script.audioContexts || []).slice(0, 12)
            }))
          } : null,
          reason: vkDebug.reason || ''
        } : null
      };
      results.push(row);
      console.log('[VK-MPD-TEST]', JSON.stringify(row));
    } catch (error) {
      const row = { episode, error: String(error?.message || error) };
      results.push(row);
      console.log('[VK-MPD-TEST]', JSON.stringify(row));
    }
  }

  const manifestResults = results.flatMap(row => row.manifestProbes || []);
  const report = {
    series: 'A visszatérők',
    season: 3,
    episodesChecked: results.length,
    episodesWithVk: results.filter(row => row.vkCount > 0).length,
    totalVkStreams: results.reduce((sum, row) => sum + (row.vkCount || 0), 0),
    manifestRequestsSucceeded: manifestResults.filter(item => item.status >= 200 && item.status < 300).length,
    mpdManifestsParsed: manifestResults.filter(item => item.isMpd).length,
    manifestsWithHungarianAudio: manifestResults.filter(item => item.languages.some(lang => /^(hu|hun)(-|$)/i.test(lang))).length,
    results
  };
  console.log('[VK-MPD-SUMMARY]', JSON.stringify(report));
  fs.mkdirSync(path.join(process.cwd(), 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'artifacts', 'sorozatcc-vk-season3.json'), JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = manifestResults.map(item =>
      '| ' + item.requestedHost + ' | ' + item.status + ' | ' + item.isMpd + ' | ' +
      item.audioAdaptationSets.map(track => track.lang || 'unlabelled').join(', ') + ' | ' + (item.error || '') + ' |'
    ).join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      '\n## VK DASH_SEP MPD inspection\n\n' +
      '- Manifest requests successful: ' + report.manifestRequestsSucceeded + '\n' +
      '- MPD manifests parsed: ' + report.mpdManifestsParsed + '\n' +
      '- Manifests containing Hungarian audio: ' + report.manifestsWithHungarianAudio + '\n\n' +
      '| CDN host | HTTP | MPD | Audio languages | Result | \n|---|---:|---|---|---|\n' + rows + '\n'
    );
  }
})().catch(error => {
  console.error('[VK-MPD-FATAL]', error);
  process.exitCode = 1;
});

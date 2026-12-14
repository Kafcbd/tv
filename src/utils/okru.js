'use strict';
const OKRU_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
// Shared OK.ru metadata/stream extraction. Source-page provenance stays separate from embed metadata.
async function extractOkRuStreams(embedUrl, providerNameOrContext = 'Filmezek', mediaMeta = null) {
  const stringLegacyCall = typeof providerNameOrContext === 'string';
  const context = stringLegacyCall ? { sourceId: providerNameOrContext, requestedMeta: mediaMeta || {}, clientIp: mediaMeta?.clientIp || null, displayTitle: mediaMeta?.displayTitle || '' } : (providerNameOrContext || {});
  const legacy = stringLegacyCall || context.legacyCall === true;
  const providerName = stringLegacyCall ? providerNameOrContext : (context.sourceId || 'OK.ru');
  const requestedMeta = context.requestedMeta || mediaMeta || {};
  const displayTitle = legacy ? (context.displayTitle || mediaMeta?.displayTitle || '') : (context.sourcePage?.title || context.displayTitle || '');
  const sourcePage = context.sourcePage && typeof context.sourcePage === 'object' ? { ...context.sourcePage } : null;

  const streams = [];
  try {
    let url = embedUrl;
    if (url.startsWith('//')) url = 'https:' + url;

    const reqHeaders = {
      'User-Agent': OKRU_UA,
      'Referer': 'https://ok.ru/'
    };
    if (context.clientIp) {
      reqHeaders['X-Forwarded-For'] = context.clientIp;
      reqHeaders['X-Real-IP'] = context.clientIp;
    }

    const res = await fetch(url, {
      headers: reqHeaders,
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) return streams;

    const html = await res.text();
    const match = html.match(/data-options="([^"]+)"/);
    if (!match) return streams;

    const decoded = match[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const opts = JSON.parse(decoded);
    const rawMeta = opts?.flashvars?.metadata;
    if (!rawMeta) return streams;

    const meta = typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta;
    const durationSec = parseInt(meta?.movie?.duration || '0', 10);

    // Reject short trailers/clips (< 40 min for movies, < 8 min for series)
    const isSeries = Boolean(requestedMeta.season || requestedMeta.type === 'series');
    if (durationSec > 0 && durationSec < (isSeries ? 480 : 2400)) {
      return streams;
    }

    const durationMins = durationSec > 0 ? Math.round(durationSec / 60) : 0;
    const durTag = durationMins > 0 ? ` • ${durationMins} perc` : '';
    const seenTrackHeights = new Set();

    const qualityMap = {
      ultra: { label: '4K UHD', height: 2160 },
      quad: { label: '1440p QHD', height: 1440 },
      fullhd: { label: '1080p FHD', height: 1080 },
      full: { label: '1080p FHD', height: 1080 },
      high: { label: '720p HD', height: 720 },
      hd: { label: '720p HD', height: 720 },
      medium: { label: '480p SD', height: 480 },
      sd: { label: '480p SD', height: 480 },
      low: { label: '360p', height: 360 },
      lowest: { label: '240p', height: 240 },
      mobile: { label: '144p', height: 144 }
    };

    // Helper to resolve canonical 1080/720/480/360 height even for 2.39:1 widescreen (e.g. 1920x800, 1280x536) or vkuser /type/N/ paths
    const resolveTrackHeight = (line, trackPath = '') => {
      const qualMatch = line.match(/QUALITY=["']?([a-z0-9]+)["']?/i);
      const qKey = (qualMatch?.[1] || '').toLowerCase();
      if (qualityMap[qKey]) return qualityMap[qKey].height;

      if (/\/type\/5\//.test(trackPath)) return 1080;
      if (/\/type\/3\//.test(trackPath)) return 720;
      if (/\/type\/2\//.test(trackPath)) return 480;
      if (/\/type\/1\//.test(trackPath)) return 360;
      if (/\/type\/0\//.test(trackPath)) return 240;
      if (/\/type\/4\//.test(trackPath)) return 144;

      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
      if (resMatch) {
        const w = parseInt(resMatch[1], 10);
        const h = parseInt(resMatch[2], 10);
        if (w >= 1800 || h >= 800) return 1080;
        if (w >= 1200 || h >= 500) return 720;
        if (w >= 800 || h >= 350) return 480;
        if (w >= 600 || h >= 240) return 360;
        return h;
      }
      return 720;
    };

    const proxyHints = {
      notWebReady: false,
      proxyHeaders: {
        request: {
          'User-Agent': OKRU_UA,
          'Referer': 'https://ok.ru/'
        }
      }
    };

    // 1. Primary: Extract locked single-resolution HLS tracks from ondemandHls (ct=28, 3s segments, zero throttling)
    if (meta.ondemandHls) {
      try {
        const hlsRes = await fetch(meta.ondemandHls, {
          headers: reqHeaders,
          signal: AbortSignal.timeout(4500)
        });
        if (hlsRes.ok) {
          const masterTxt = await hlsRes.text();
          const lines = masterTxt.split('\n').map(l => l.trim()).filter(Boolean);
          const tracks = [];
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
              const nextLine = lines[i + 1];
              if (nextLine && !nextLine.startsWith('#')) {
                const height = resolveTrackHeight(lines[i], nextLine);
                if (height < 360) continue;
                const label = height >= 1080 ? '1080p FHD' : height >= 720 ? '720p HD' : height >= 480 ? '480p SD' : '360p';
                const trackUrl = new URL(nextLine, meta.ondemandHls).toString();
                tracks.push({ height, label, trackUrl });
              }
            }
          }
          tracks.sort((a, b) => b.height - a.height);
          for (const tr of tracks) {
            if (seenTrackHeights.has(tr.height)) continue;
            seenTrackHeights.add(tr.height);
            streams.push({
              name: `[HU] ${providerName} (OK.ru) ${tr.label}`,
              title: `${displayTitle || meta.movie?.title || 'Magyar Stream'}\n🇭🇺 ${providerName} • OK.ru Fix ${tr.label} HLS${durTag} • Szinkron`,
              ...(!legacy && sourcePage ? { sourcePage } : {}),
              ...(!legacy ? { embed: { provider: 'ok.ru', title: meta.movie?.title || '', url } } : {}),
              url: tr.trackUrl,
              quality: tr.height >= 1080 ? '1080p' : tr.height >= 720 ? '720p' : tr.height >= 480 ? '480p' : '360p',
              height: tr.height,
              source: providerName.toLowerCase(),
              behaviorHints: {
                ...proxyHints,
                bingeGroup: `hu-${providerName.toLowerCase()}-okru-hls-${tr.height}`
              }
            });
          }
        }
      } catch (e) {}
    }

    // 2. Secondary: Extract locked single-resolution HLS tracks from hlsManifestUrl (ct=8, `/video/index.m3u8`)
    if (meta.hlsManifestUrl) {
      try {
        const hlsRes = await fetch(meta.hlsManifestUrl, {
          headers: reqHeaders,
          signal: AbortSignal.timeout(4500)
        });
        if (hlsRes.ok) {
          const masterTxt = await hlsRes.text();
          const lines = masterTxt.split('\n').map(l => l.trim()).filter(Boolean);
          const tracks = [];
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
              const nextLine = lines[i + 1];
              if (nextLine && !nextLine.startsWith('#')) {
                const height = resolveTrackHeight(lines[i], nextLine);
                if (height < 360) continue;
                const label = height >= 1080 ? '1080p FHD' : height >= 720 ? '720p HD' : height >= 480 ? '480p SD' : '360p';
                const baseTrackUrl = new URL(nextLine, meta.hlsManifestUrl).toString();
                const trackUrl = baseTrackUrl.endsWith('.m3u8')
                  ? baseTrackUrl
                  : `${baseTrackUrl.replace(/\/?$/, '/')}index.m3u8`;
                tracks.push({ height, label, trackUrl });
              }
            }
          }
          tracks.sort((a, b) => b.height - a.height);
          for (const tr of tracks) {
            if (seenTrackHeights.has(tr.height)) continue;
            seenTrackHeights.add(tr.height);
            streams.push({
              name: `[HU] ${providerName} (OK.ru) ${tr.label}`,
              title: `${displayTitle || meta.movie?.title || 'Magyar Stream'}\n🇭🇺 ${providerName} • OK.ru Fix ${tr.label} HLS${durTag} • Szinkron`,
              ...(sourcePage ? { sourcePage } : {}),
              embed: { provider: 'ok.ru', title: meta.movie?.title || '', url },
              url: tr.trackUrl,
              quality: tr.height >= 1080 ? '1080p' : tr.height >= 720 ? '720p' : tr.height >= 480 ? '480p' : '360p',
              height: tr.height,
              source: providerName.toLowerCase(),
              behaviorHints: {
                ...proxyHints,
                bingeGroup: `hu-${providerName.toLowerCase()}-okru-hls-${tr.height}`
              }
            });
          }
        }
      } catch (e) {}
    }

    // 3. Fallback: Direct MP4 links for any resolution height not already covered by HLS tracks
    if (Array.isArray(meta.videos)) {
      for (const v of meta.videos) {
        if (!v.url || v.disallowed) continue;
        const q = qualityMap[v.name] || { label: v.name, height: 480 };
        if (q.height < 360 || seenTrackHeights.has(q.height)) continue;
        seenTrackHeights.add(q.height);
        streams.push({
          name: `[HU] ${providerName} (OK.ru MP4) ${q.label}`,
          title: `${displayTitle || meta.movie?.title || 'Magyar Stream'}\n🇭🇺 ${providerName} • OK.ru ${q.label} MP4${durTag} • Szinkron`,
          ...(!legacy && sourcePage ? { sourcePage } : {}),
          ...(!legacy ? { embed: { provider: 'ok.ru', title: meta.movie?.title || '', url } } : {}),
          url: v.url,
          quality: q.height >= 1080 ? '1080p' : q.height >= 720 ? '720p' : q.height >= 480 ? '480p' : '360p',
          height: q.height,
          source: providerName.toLowerCase(),
          behaviorHints: {
            ...proxyHints,
            bingeGroup: `hu-${providerName.toLowerCase()}-okru-mp4-${q.height}`
          }
        });
      }
    }
  } catch (e) {
    // Ignore error
  }
  return streams;
}

module.exports = { extractOkRuStreams };

const { getChannelEpg, formatEpgStreamBanner } = require('./epg');
const DEFAULT_EPG_TIMEOUT_MS = 800;
function withTimeout(promise, timeoutMs) {
  let timer;
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); })])
    .finally(() => clearTimeout(timer));
}
function formatLiveReleaseInfo(epg) {
  const parts = [];
  if (epg?.current?.startHm && epg?.current?.endHm) parts.push(epg.current.startHm + '–' + epg.current.endHm);
  if (epg?.upcoming?.[0]?.title) parts.push('Köv: ' + epg.upcoming[0].title);
  return parts.join(' • ');
}
async function enrichLiveCatalogMetas(metas, options = {}) {
  if (!Array.isArray(metas) || metas.length === 0) return [];
  const getEpg = options.getChannelEpg || getChannelEpg;
  const formatBanner = options.formatEpgStreamBanner || formatEpgStreamBanner;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(0, options.timeoutMs) : DEFAULT_EPG_TIMEOUT_MS;
  return Promise.all(metas.map(async meta => {
    try {
      const epg = await withTimeout(Promise.resolve().then(() => getEpg(meta.name, meta.id)), timeoutMs);
      if (!epg) return meta;
      const currentTitle = String(epg.current?.title || '').trim();
      const banner = formatBanner(epg);
      const releaseInfo = formatLiveReleaseInfo(epg);
      return {
        ...meta,
        ...(currentTitle ? { name: meta.name + ' • ' + currentTitle } : {}),
        ...(releaseInfo ? { releaseInfo } : {}),
        ...(banner ? { description: banner } : {})
      };
    } catch { return meta; }
  }));
}
module.exports = { enrichLiveCatalogMetas, formatLiveReleaseInfo, DEFAULT_EPG_TIMEOUT_MS };

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const { unpackPacker, decodeVoePayload, resolveRpmStream } = require('./crypto_decoders');
const { extractVideaStreams, extractIndavideoStreams } = require('./videa_indavideo');

/**
 * Universal Direct HTTP Stream Unpacker for Hungarian Aggregators
 * Converts embed links (VOE, Filemoon, Streamwish, Vidmoly, OK.ru, Mixdrop, DoodStream, Videa, Indavideo, RPM)
 * into direct `.m3u8` / `.mp4` streams with required Referer/Origin headers.
 */

async function extractVidmoly(embedUrl, sourceLabel = 'Vidmoly', customTitle = '', clientIp = null) {
  const streams = [];
  try {
    let url = embedUrl;
    const wMatch = url.match(/\/w\/([a-zA-Z0-9]+)/);
    if (wMatch) {
      url = `https://vidmoly.biz/embed-${wMatch[1]}.html`;
    } else if (url.includes('/embed-')) {
      url = url.replace(/https?:\/\/[^/]+/, 'https://vidmoly.biz');
    }
    const huIp = clientIp || '185.112.156.1';
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Referer: 'https://vidmoly.biz/',
        'X-Forwarded-For': huIp,
        'Client-IP': huIp,
        'X-Real-IP': huIp
      },
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) return streams;
    const html = await res.text();

    const m3u8 = html.match(/(https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*)/i);
    if (m3u8) {
      const reqHeaders = {
        Referer: 'https://vidmoly.biz/',
        Origin: 'https://vidmoly.biz',
        'User-Agent': UA
      };
      streams.push({
        name: `🇭🇺 ${sourceLabel}\n1080p HLS`,
        title: `🎬 ${customTitle || sourceLabel}\n📺 1080p HLS (m3u8) • 🔊 Magyar • 🌐 Vidmoly Direct`,
        url: m3u8[1],
        playerUrl: url,
        quality: '1080p',
        height: 1080,
        isHls: true,
        hoster: 'Vidmoly',
        headers: reqHeaders,
        behaviorHints: {
          notWebReady: false,
          proxyHeaders: { request: reqHeaders }
        }
      });
    }
  } catch (e) {}
  return streams;
}

async function extractVoe(embedUrl, sourceLabel = 'VOE', customTitle = '', clientIp = null) {
  const streams = [];
  try {
    const huIp = clientIp || '185.112.156.1';
    let currentUrl = embedUrl;

    const slugMatch = currentUrl.match(/(?:voe\.[a-z]+|susanexpectcare\.com)\/(?:e\/|d\/)?([a-zA-Z0-9]+)/i);
    const slug = slugMatch ? slugMatch[1] : null;

    let html = '';
    try {
      const res = await fetch(currentUrl, {
        headers: {
          'User-Agent': UA,
          Referer: 'https://voe.sx/',
          'X-Forwarded-For': huIp,
          'Client-IP': huIp,
          'X-Real-IP': huIp
        },
        signal: AbortSignal.timeout(5000)
      });
      if (res.ok) {
        html = await res.text();
      }
    } catch (e) {}

    // If voe.sx is blocked by DDoS-Guard / Cloudflare challenge on datacenter IPs,
    // directly query the active mirror domain (susanexpectcare.com) which has no challenge
    if ((!html || html.includes('DDoS-Guard') || html.includes('ddos-guard') || html.length < 2000) && slug) {
      try {
        const mirrorUrl = `https://susanexpectcare.com/${slug}`;
        const mirrorRes = await fetch(mirrorUrl, {
          headers: {
            'User-Agent': UA,
            Referer: 'https://voe.sx/',
            'X-Forwarded-For': huIp,
            'Client-IP': huIp,
            'X-Real-IP': huIp
          },
          signal: AbortSignal.timeout(5000)
        });
        if (mirrorRes.ok) {
          const mirrorHtml = await mirrorRes.text();
          if (mirrorHtml.includes('<script type="application/json">') || mirrorHtml.includes('hls')) {
            currentUrl = mirrorUrl;
            html = mirrorHtml;
          }
        }
      } catch (e) {}
    }

    // Follow JS window.location.href redirect used by VOE mirror domains
    const jsRedirect = html.match(/window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
    if (jsRedirect && !html.includes('<script type="application/json">')) {
      currentUrl = jsRedirect[1];
      try {
        html = await fetch(currentUrl, {
          headers: {
            'User-Agent': UA,
            Referer: embedUrl,
            'X-Forwarded-For': huIp,
            'Client-IP': huIp,
            'X-Real-IP': huIp
          },
          signal: AbortSignal.timeout(5000)
        }).then((r) => r.text());
      } catch (e) {}
    }

    const origin = new URL(currentUrl).origin;
    const headers = { Referer: `${origin}/`, Origin: origin, 'User-Agent': UA };

    // 1. New 5-step JSON payload inside <script type="application/json">["..."]</script>
    const jsonScriptMatch = html.match(/<script type="application\/json">\["([^"]+)"\]<\/script>/i);
    if (jsonScriptMatch) {
      const data = decodeVoePayload(jsonScriptMatch[1]);
      if (data) {
        if (data.source && data.source.startsWith('http')) {
          streams.push({
            name: `🇭🇺 ${sourceLabel}\n1080p HLS`,
            title: `🎬 ${customTitle || sourceLabel}\n📺 1080p HLS (m3u8) • 🔊 Magyar • 🌐 VOE Direct`,
            url: data.source,
            playerUrl: currentUrl,
            quality: '1080p',
            height: 1080,
            isHls: true,
            hoster: 'VOE',
            headers,
            behaviorHints: {
              notWebReady: false,
              proxyHeaders: { request: headers }
            }
          });
        }
        if (data.direct_access_url && data.direct_access_url.startsWith('http')) {
          streams.push({
            name: `🇭🇺 ${sourceLabel}\n720p MP4`,
            title: `🎬 ${customTitle || sourceLabel}\n📺 Direct MP4 • 🔊 Magyar • 🌐 VOE Direct`,
            url: data.direct_access_url,
            playerUrl: currentUrl,
            quality: '720p',
            height: 720,
            isHls: false,
            hoster: 'VOE',
            headers,
            behaviorHints: {
              notWebReady: false,
              proxyHeaders: { request: headers }
            }
          });
        }
      }
    }

    // 2. Classic hls / mp4 variable fallback
    if (streams.length === 0) {
      const hlsMatch = html.match(/['"]hls['"]\s*:\s*['"]([^'"]+)['"]/i);
      if (hlsMatch) {
        let u = hlsMatch[1];
        if (!u.startsWith('http')) {
          try { u = Buffer.from(u, 'base64').toString('utf8'); } catch {}
        }
        if (u.startsWith('http')) {
          streams.push({
            name: `🇭🇺 ${sourceLabel}\nHD HLS`,
            title: `🎬 ${customTitle || sourceLabel}\n📺 HD HLS • 🔊 Magyar • 🌐 VOE Direct`,
            url: u,
            quality: 1080,
            isHls: true,
            headers
          });
        }
      }
    }
  } catch {}
  return streams;
}

async function extractPackerHoster(embedUrl, sourceLabel = 'Stream', customTitle = '', hostName = 'Hoster') {
  const streams = [];
  try {
    const r = await fetch(embedUrl, {
      headers: { 'User-Agent': UA, Referer: embedUrl },
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return streams;
    const html = await r.text();
    const unpacked = unpackPacker(html) || html;
    const origin = new URL(r.url || embedUrl).origin;
    const headers = { Referer: `${origin}/`, Origin: origin, 'User-Agent': UA };

    const m3u8Matches = [...unpacked.matchAll(/(https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*)/gi)];
    const seen = new Set();
    for (const m of m3u8Matches) {
      const u = m[1].replace(/\\+/g, '');
      if (seen.has(u)) continue;
      seen.add(u);
      streams.push({
        name: `🇭🇺 ${sourceLabel}\n1080p`,
        title: `🎬 ${customTitle || sourceLabel}\n📺 HD HLS • 🔊 Magyar • 🌐 ${hostName}`,
        url: u,
        quality: 1080,
        isHls: true,
        headers
      });
    }

    if (streams.length === 0) {
      const mp4Matches = [...unpacked.matchAll(/(https?:\/\/[^\s"'<>\\]+\.mp4[^\s"'<>\\]*)/gi)];
      for (const m of mp4Matches) {
        const u = m[1].replace(/\\+/g, '');
        if (seen.has(u) || u.includes('Big_Buck_Bunny')) continue;
        seen.add(u);
        streams.push({
          name: `🇭🇺 ${sourceLabel}\n720p`,
          title: `🎬 ${customTitle || sourceLabel}\n📺 Direct MP4 • 🔊 Magyar • 🌐 ${hostName}`,
          url: u,
          quality: 720,
          headers
        });
      }
    }
  } catch {}
  return streams;
}

async function extractOkRu(embedUrl, contextOrSourceLabel = 'OK.ru', customTitle = '') {
  const { extractOkRuStreams } = require('./okru');
  if (contextOrSourceLabel && typeof contextOrSourceLabel === 'object') return extractOkRuStreams(embedUrl, contextOrSourceLabel);
  return extractOkRuStreams(embedUrl, contextOrSourceLabel, { displayTitle: customTitle || '' });
}

/**
 * Main dispatcher: Given any embed URL found on a Hungarian streaming site,
 * attempts to resolve direct HTTP streams (`.m3u8` / `.mp4`).
 */
function normalizeResolverContext(contextOrSourceLabel, customTitle = '', clientIp = null) {
  if (contextOrSourceLabel && typeof contextOrSourceLabel === 'object') return { ...contextOrSourceLabel, sourceId: contextOrSourceLabel.sourceId || 'Magyar', sourcePage: contextOrSourceLabel.sourcePage || null, requestedMeta: contextOrSourceLabel.requestedMeta || {}, clientIp: contextOrSourceLabel.clientIp || null };
  return { sourceId: contextOrSourceLabel || 'Magyar', sourcePage: null, requestedMeta: {}, clientIp, displayTitle: customTitle || '', legacyCall: true };
}
function attachResolverContext(streams, context, provider) {
  if (!Array.isArray(streams) || !context || context.legacyCall) return streams;
  return streams.map(stream => ({ ...stream, ...(context.sourcePage ? { sourcePage: { ...context.sourcePage } } : {}), embed: stream.embed || { provider, title: stream.videoTitle || String(stream.title || '').split(String.fromCharCode(10), 1)[0], url: stream.playerUrl || '' } }));
}
async function resolveAnyEmbed(rawUrl, contextOrSourceLabel = 'Magyar', customTitle = '', clientIp = null) {
  const context = normalizeResolverContext(contextOrSourceLabel, customTitle, clientIp);
  const sourceLabel = context.sourceId;
  customTitle = context.sourcePage?.title || context.displayTitle || customTitle || '';
  clientIp = context.clientIp || clientIp || null;
  if (!rawUrl || typeof rawUrl !== 'string') return [];
  let url = rawUrl.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!url.startsWith('http')) return [];

  const lower = url.toLowerCase();

  if (lower.includes('videa.hu') || lower.includes('videakid.hu')) {
    return attachResolverContext(await extractVideaStreams(url, context), context, 'videa');
  }
  if (lower.includes('indavideo.hu')) {
    return attachResolverContext(await extractIndavideoStreams(url, context), context, 'indavideo');
  }
  if (lower.includes('rpmstream') || lower.includes('rpmvid') || lower.includes('rpmhub') || lower.includes('rpmshare')) {
    const rpm = await resolveRpmStream(url, context);
    if (rpm) {
      return attachResolverContext([{
        name: `🇭🇺 ${sourceLabel}\n1080p`,
        title: `🎬 ${customTitle || rpm.title || sourceLabel}\n📺 1080p HLS • 🔊 Magyar • 🌐 RPM Direct`,
        url: rpm.url,
        quality: 1080,
        isHls: true,
        headers: rpm.headers,
        embed: { provider: 'rpm', title: rpm.title || '', url }
      }], context, 'rpm');
    }
    return [];
  }
  const isVoeCandidate = (
    lower.includes('voe.sx') ||
    lower.includes('voe.') ||
    lower.includes('voe-') ||
    lower.includes('shanelocaldog') ||
    lower.includes('walterprettytheir') ||
    lower.includes('yodelswart') ||
    lower.includes('launchreliant') ||
    lower.includes('diananatureforeign') ||
    lower.includes('susanexpectcare') ||
    lower.includes('jilliandeborah') ||
    lower.includes('reputationsicklyheavily') ||
    lower.includes('tupacpreston') ||
    lower.includes('cloudwindow') ||
    lower.includes('ugc-cdn') ||
    lower.includes('eunice') ||
    lower.includes('generousdiscipline') ||
    lower.includes('audaciouscarpenter') ||
    lower.includes('fractional') ||
    lower.includes('timely') ||
    lower.includes('fidget') ||
    lower.includes('wolf') ||
    lower.includes('leona') ||
    lower.includes('stephanie') ||
    lower.includes('donald') ||
    lower.includes('mikayla') ||
    lower.includes('greys')
  );
  if (isVoeCandidate) {
    const voeStreams = await extractVoe(url, sourceLabel, customTitle, clientIp);
    if (voeStreams && voeStreams.length > 0) return attachResolverContext(voeStreams, context, 'voe');
  }
  if (lower.includes('ok.ru') || lower.includes('odnoklassniki.ru')) {
    return attachResolverContext(await extractOkRu(url, context), context, 'ok.ru');
  }
  if (lower.includes('vidmoly')) {
    const vidmolyStreams = await extractVidmoly(url, sourceLabel, customTitle, clientIp);
    if (vidmolyStreams.length > 0) return attachResolverContext(vidmolyStreams, context, 'vidmoly');
  }
  if (
    lower.includes('filemoon') ||
    lower.includes('kerapoxy') ||
    lower.includes('streamwish') ||
    lower.includes('wishembed') ||
    lower.includes('vidoza') ||
    lower.includes('speedfiles') ||
    lower.includes('luluvdo') ||
    lower.includes('Goodstream'.toLowerCase()) ||
    lower.includes('supervideo')
  ) {
    const hostDomain = new URL(url).hostname.replace(/^www\./, '');
    return attachResolverContext(await extractPackerHoster(url, sourceLabel, customTitle, hostDomain), context, hostDomain);
  }

  // Direct .m3u8 or .mp4 URL
  if (/\.m3u8(\?|$)/i.test(lower)) {
    const origin = new URL(url).origin;
    return attachResolverContext([{
      name: `🇭🇺 ${sourceLabel}\nHD HLS`,
      title: `🎬 ${customTitle || sourceLabel}\n📺 HLS Stream • 🔊 Magyar`,
      url,
      quality: 1080,
      isHls: true,
      headers: { Referer: `${origin}/`, Origin: origin, 'User-Agent': UA }
    }], context, 'direct');
  }
  const { resolveExtraNetMoziHoster } = require('./netmozi_hosters');
  const extraStreams = await resolveExtraNetMoziHoster(url, sourceLabel, customTitle);
  if (extraStreams !== null) return attachResolverContext(extraStreams, context, 'netmozi');

  if (/\.mp4(\?|$)/i.test(lower)) {
    const origin = new URL(url).origin;
    const reqHeaders = { Referer: `${origin}/`, Origin: origin, 'User-Agent': UA };
    return attachResolverContext([{
      name: `🇭🇺 ${sourceLabel}\n720p MP4`,
      title: `🎬 ${customTitle || sourceLabel}\n📺 Direct MP4 • 🔊 Magyar`,
      url,
      playerUrl: url,
      quality: '720p',
      height: 720,
      isHls: false,
      headers: reqHeaders,
      behaviorHints: {
        notWebReady: false,
        proxyHeaders: { request: reqHeaders }
      }
    }], context, 'direct');
  }

  // Smart fallback: check if unknown URL might be an unlisted VOE mirror
  if (/^https?:\/\/[^/]+\/(?:[a-zA-Z0-9]{8,20}|e\/[a-zA-Z0-9]+|d\/[a-zA-Z0-9]+)\/?$/.test(url)) {
    try {
      const voeFallback = await extractVoe(url, sourceLabel, customTitle, clientIp);
      if (voeFallback && voeFallback.length > 0) return attachResolverContext(voeFallback, context, 'voe');
    } catch (e) {}
  }

  return [];
}

module.exports = {
  normalizeResolverContext,
  attachResolverContext,
  extractVidmoly,
  extractVoe,
  extractPackerHoster,
  extractOkRu,
  resolveAnyEmbed
};

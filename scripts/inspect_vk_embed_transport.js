const fs = require('node:fs');
const path = require('node:path');

const SOURCES = [
  'https://st.vk.com/dist/projects/vkvideo-embed/entrypoints/core_spa.773b8f46.js',
  'https://st.vk.com/dist/projects/vkvideo-embed/entrypoints/973.7c61629e.js'
];
const TERMS = [
  'getEmbedFetchService', 'video.getEmbed', 'getEmbed', 'videoGetEmbed',
  'fetchOptions', 'track_code', 'owner_id', 'partner_name', 'ref_url',
  'video.data', 'playerOptions', 'DASH_SEP', 'availableAudioStreams',
  'audioTracksMap', 'audioStreamsMap', '/method/${this.method}',
  'bodyParams', 'apiConfig', 'apiConfig.accessToken', 'access_token',
  'getEmbed(e', 'callApi(e,t)', 'videoApi.getEmbed', 'refDomain', 'partnerName',
  'api.vk.ru', 'api.vk.com', 'fetchOptions.method', 'URLSearchParams',
  'async function eN', 'function eN', 'eN(e,t)', 'methodParams', 'apiConfig.domain',
  'new URL', 'fetch(', 'requestUrl', 'method}', 'this.url', 'setApiConfig',
  'setApiConfig:n1', 'accessToken', 'authorizationHeader', 'apiConfigDomains',
  'window.vkApi', 'setLoginConfig', 'localStorage', 'getAccessToken', 'setAccessToken',
  'window.vk', 'apiConfig.version', 'apiConfig.authorizationHeader', 'window.ajax',
  'web_token', 'onTokenRegenerate', 'auth.getToken', 'new eu({token', 'baseUrl',
  'filteredParams', 'credentials:', 's$.L2', 's$.i$', 'client_secret', 'client_id',
  'video.getWebToken', 'auth.getAnonymToken', 'get_anonym_token', 'login.vk.ru',
  'oauth.vk.ru', 'apiDomain'
];
const REDACT = (value, maxLength = 1800) => String(value || '')
  .replace(/https?:\/\/[^\s"'<>]+/g, value => { try { const u = new URL(value); return u.origin + u.pathname + (u.search ? '?[query-redacted]' : ''); } catch { return '[URL]'; } })
  .replace(/([?&](?:token|auth|sig|signature|hash|access_token|key|expires?|tkn)=)[^&"'\s]+/gi, '$1[REDACTED]')
  .replace(/(["'](?:hash|token|access_token|track_code)["']\s*:\s*["'])[^"']+(["'])/gi, '$1[REDACTED]$2')
  .replace(/\s+/g, ' ')
  .slice(0, maxLength);
function contexts(source, term, radius = 420, limit = 12) {
  const out = [];
  let from = 0;
  while (out.length < limit) {
    const at = source.indexOf(term, from);
    if (at < 0) break;
    out.push({ offset: at, text: REDACT(source.slice(Math.max(0, at-radius), Math.min(source.length, at+radius)), radius > 1000 ? 18000 : 1800) });
    from = at + term.length;
  }
  return out;
}
async function main() {
  const report = { inspectedAt: new Date().toISOString(), sources: [] };
  for (const url of SOURCES) {
    const item = { source: url.split('/').pop(), status: 0, bytes: 0, terms: {}, endpointHints: [], chunkHints: [] };
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': '*/*' }, signal: AbortSignal.timeout(25000) });
      item.status = response.status;
      const body = await response.text();
      item.bytes = Buffer.byteLength(body);
      if (response.ok) {
        for (const term of TERMS) {
          const radius = /(?:window\.vkApi|setApiConfig|apiConfigDomains|setAccessToken)/.test(term) ? 14000 : /(?:web_token|onTokenRegenerate|auth\.getToken|s\$\.)/.test(term) ? 10000 : 420;
          const hits = contexts(body, term, radius, 4);
          if (hits.length) item.terms[term] = hits;
        }
        const endpointPattern = /(?:https?:\/\/[^"'\s]{0,180}|\/[^"'\s]{0,180})(?:video\.getEmbed|getEmbed|method|api|rpc)[^"'\s]{0,180}/gi;
        item.endpointHints = [...body.matchAll(endpointPattern)].slice(0, 30).map(m => REDACT(m[0]));
        const chunkPattern = /(?:import\s*\(|__webpack_require__\.e\(|\.e\()\s*["'(]?([0-9]{2,8})/g;
        item.chunkHints = [...body.matchAll(chunkPattern)].slice(0, 80).map(m => m[1]);
        item.uniqueChunkHints = [...new Set(item.chunkHints)];
        const sourceMap = body.match(/sourceMappingURL=([^\s*]+)/);
        item.sourceMap = sourceMap ? REDACT(sourceMap[1]) : '';
      } else item.error = 'HTTP_' + response.status;
    } catch (error) { item.error = String(error?.message || error).slice(0, 300); }
    report.sources.push(item);
  }
  fs.mkdirSync(path.join(process.cwd(), 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'artifacts', 'vk-embed-transport.json'), JSON.stringify(report, null, 2));
  console.log('[VK-EMBED-TRANSPORT]', JSON.stringify(report));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
, 'client_secret', 'client_id', 'video.getWebToken', 'auth.getAnonymToken', 'get_anonym_token', 'login.vk.ru', 'oauth.vk.ru',
  'webpackChunk', 'chunkFilename', 'chunks/', '__webpack_require__.u', 'i.u=', 'script.src'
];
const REDACT = (value, maxLength = 1800) => String(value || '')
  .replace(/https?:\/\/[^\s"'<>]+/g, value => { try { const u = new URL(value); return u.origin + u.pathname + (u.search ? '?[query-redacted]' : ''); } catch { return '[URL]'; } })
  .replace(/([?&](?:token|auth|sig|signature|hash|access_token|key|expires?|tkn)=)[^&"'\s]+/gi, '$1[REDACTED]')
  .replace(/(["'](?:hash|token|access_token|track_code)["']\s*:\s*["'])[^"']+(["'])/gi, '$1[REDACTED]$2')
  .replace(/\s+/g, ' ')
  .slice(0, maxLength);
function contexts(source, term, radius = 420, limit = 12) {
  const out = [];
  let from = 0;
  while (out.length < limit) {
    const at = source.indexOf(term, from);
    if (at < 0) break;
    out.push({ offset: at, text: REDACT(source.slice(Math.max(0, at-radius), Math.min(source.length, at+radius)), radius > 1000 ? 18000 : 1800) });
    from = at + term.length;
  }
  return out;
}
async function main() {
  const report = { inspectedAt: new Date().toISOString(), sources: [] };
  for (const url of SOURCES) {
    const item = { source: url.split('/').pop(), status: 0, bytes: 0, terms: {}, endpointHints: [], chunkHints: [] };
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': '*/*' }, signal: AbortSignal.timeout(25000) });
      item.status = response.status;
      const body = await response.text();
      item.bytes = Buffer.byteLength(body);
      if (response.ok) {
        for (const term of TERMS) {
          const radius = /window\.vkApi|setApiConfig|apiConfigDomains|setAccessToken/.test(term) ? 14000 : /web_token|onTokenRegenerate|auth\.getToken/.test(term) ? 2400 : 420;
          const hits = contexts(body, term, radius, 4);
          if (hits.length) item.terms[term] = hits;
        }
        const endpointPattern = /(?:https?:\/\/[^"'\s]{0,180}|\/[^"'\s]{0,180})(?:video\.getEmbed|getEmbed|method|api|rpc)[^"'\s]{0,180}/gi;
        item.endpointHints = [...body.matchAll(endpointPattern)].slice(0, 30).map(m => REDACT(m[0]));
        const chunkPattern = /(?:import\s*\(|__webpack_require__\.e\(|\.e\()\s*["'(]?([0-9]{2,8})/g;
        item.chunkHints = [...body.matchAll(chunkPattern)].slice(0, 80).map(m => m[1]);
        item.uniqueChunkHints = [...new Set(item.chunkHints)];
        const sourceMap = body.match(/sourceMappingURL=([^\s*]+)/);
        item.sourceMap = sourceMap ? REDACT(sourceMap[1]) : '';
      } else item.error = 'HTTP_' + response.status;
    } catch (error) { item.error = String(error?.message || error).slice(0, 300); }
    report.sources.push(item);
  }
  fs.mkdirSync(path.join(process.cwd(), 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'artifacts', 'vk-embed-transport.json'), JSON.stringify(report, null, 2));
  console.log('[VK-EMBED-TRANSPORT]', JSON.stringify(report));
}
main().catch(error => { console.error(error); process.exitCode = 1; });

'use strict';

const url = 'https://bysefujedu.com/assets/pow-Bwyr3WUV.js';
const userAgent = 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function main() {
  const response = await fetch(url, {
    headers: { 'User-Agent': userAgent, Referer: 'https://bysefujedu.com/' },
    signal: AbortSignal.timeout(20000)
  });
  const source = await response.text();
  console.log('asset_status=' + response.status + ' bytes=' + source.length);
  if (!response.ok) throw new Error('Byse bundle request failed: HTTP ' + response.status);

  const names = ['Wn', 'Vn', 'Fn', 'Jn', 'Pt', 'Qn', 'Zt', 'Nn', 'Cn', 'ar', 'fr', 'er', 'tr', 'qe', 'Yn', 'Gn', 'sr', 'cr', 'zn'];
  for (const name of names) {
    const markers = [name + '=async', name + '=(', name + '='];
    let index = -1;
    for (const marker of markers) {
      index = source.indexOf(marker);
      if (index >= 0) break;
    }
    console.log('\n===== ' + name + ' @ ' + index + ' =====');
    console.log(index >= 0 ? source.slice(index, index + (name === 'sr' ? 14000 : name === 'cr' || name === 'fr' || name === 'Qn' ? 4000 : 2600)) : 'NOT_FOUND');
  }

  const embedUrl = 'https://bysefujedu.com/e/9ehec1ki6aed';
  const page = await fetch(embedUrl, {
    headers: { 'User-Agent': userAgent, Referer: 'https://dmdamedia.hu/a_visszaterok_the100/3.evad/4.resz' },
    signal: AbortSignal.timeout(20000)
  });
  const html = await page.text();
  console.log('\n===== EMBED PAGE status=' + page.status + ' bytes=' + html.length + ' =====');
  const scripts = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(match => match[1]);
  console.log('script_urls=' + JSON.stringify(scripts));
  for (const rawUrl of scripts) {
    const scriptUrl = new URL(rawUrl, embedUrl).toString();
    const jsResponse = await fetch(scriptUrl, {
      headers: { 'User-Agent': userAgent, Referer: embedUrl },
      signal: AbortSignal.timeout(20000)
    });
    const js = await jsResponse.text();
    console.log('\n===== SCRIPT ' + scriptUrl + ' status=' + jsResponse.status + ' bytes=' + js.length + ' =====');
    const chunks = [...js.matchAll(/["'](\.?\/[^"']+\.js)["']/g)].map(match => match[1]);
    console.log('dynamic_chunks=' + JSON.stringify(chunks.slice(0, 60)));
    const resources = [{ url: scriptUrl, text: js }];
    for (const chunk of [...new Set(chunks)].filter(value => /videoPagesBundle/i.test(value)).slice(0, 10)) {
      const chunkUrl = new URL(chunk, scriptUrl).toString();
      const chunkResponse = await fetch(chunkUrl, {
        headers: { 'User-Agent': userAgent, Referer: embedUrl },
        signal: AbortSignal.timeout(20000)
      });
      const chunkText = await chunkResponse.text();
      if (chunkResponse.ok && chunkText.length > 1000) resources.push({ url: chunkUrl, text: chunkText });
    }
    for (const resource of resources) {
      for (const marker of ['Mt=async', 'await Mt', 'Mt(', 'Ct=', 'embedParentHost', 'embedParentReferrer', 'embedParentFrame', 'Va=async', 'Pa=async', 'captcha/verify', 'embed/captcha', 'pow_nonce', 'pow_token', 'X-Captcha-Token', 'playback', 'embed/playback', 'captcha']) {
        let index = resource.text.indexOf(marker);
        let shown = 0;
        while (index >= 0 && shown < 20) {
          console.log('\\n--- ' + marker + ' in ' + resource.url + ' @ ' + index + ' ---\\n' + resource.text.slice(Math.max(0, index - 1800), index + (marker.endsWith('=async') ? 6500 : 2600)));
          index = resource.text.indexOf(marker, index + marker.length);
          shown += 1;
        }
      }
    }
  }
}

main().catch(error => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});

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
}

main().catch(error => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});

'use strict';
const hosts = ['bysefujedu.com', 'byse.com', 'byse.to'];
const code = '7tzp3c9kr0zl';
(async () => {
  for (const host of hosts) {
    for (const method of ['GET', 'POST']) {
      const url = 'https://' + host + '/api/videos/access/challenge';
      try {
        const response = await fetch(url, {
          method,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
            'Accept': 'application/json',
            'Origin': 'https://' + host,
            'Referer': 'https://' + host + '/e/' + code,
            ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {})
          },
          ...(method === 'POST' ? { body: '{}' } : {}),
          signal: AbortSignal.timeout(12000),
          redirect: 'manual'
        });
        const body = await response.text();
        console.log(JSON.stringify({ host, method, status: response.status, location: response.headers.get('location'), contentType: response.headers.get('content-type'), body: body.slice(0, 500) }));
      } catch (error) {
        console.log(JSON.stringify({ host, method, error: error.message }));
      }
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

// Probe endpoint matrix includes host and method combinations.

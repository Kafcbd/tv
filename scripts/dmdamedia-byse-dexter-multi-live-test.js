'use strict';
const { extractByseStreams } = require('../src/scrapers/dmdamedia');

const cases = [
  { label: 'Dexter S01E01', code: '7tzp3c9kr0zl', page: 'https://dmdamedia.hu/dexter/1.evad/1.resz' },
  { label: 'Dexter: Eredendő bűn S01E01', code: '9svmsylr6xjm', page: 'https://dmdamedia.hu/dexter_eredendo_bun/1.evad/1.resz' },
  { label: 'Dexter: Feltámadás S01E01', code: '19ylpcbe0mxn', page: 'https://dmdamedia.hu/dexter_feltamadas/1.evad/1.resz' },
  { label: 'Control: A visszatérők S03E04', code: '9ehec1ki6aed', page: 'https://dmdamedia.hu/a_visszaterok_the100/3.evad/4.resz' }
];

(async () => {
  for (const item of cases) {
    const diagnostics = [];
    const result = await extractByseStreams(
      'https://bysefujedu.com/e/' + item.code,
      diagnostics,
      item.page
    );
    console.log(JSON.stringify({
      test: item.label,
      code: item.code,
      title: result?.videoTitle || null,
      blocked: result?.nativePlaybackBlocked || false,
      reason: result?.reason || null,
      reasonDetail: result?.reasonDetail || null,
      sourceCount: result?.sources?.length || 0,
      qualities: (result?.sources || []).map(source => source.quality || source.height || null),
      steps: diagnostics.filter(entry => entry.event === 'byse_http_response')
        .map(entry => ({ step: entry.step, status: entry.status, ok: entry.ok })),
      events: diagnostics.filter(entry => /fingerprint|attest|pow|verify|playback|decrypt/.test(entry.event))
        .map(entry => ({ event: entry.event, confidence: entry.confidence, status: entry.status, reason: entry.reason, error: entry.error }))
    }, null, 2));
  }
})().catch(error => {
  console.error('[Byse multi-code diagnostic failed]', error?.stack || error);
  process.exitCode = 1;
});

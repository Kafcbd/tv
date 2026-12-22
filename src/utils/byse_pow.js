'use strict';
const BE = 512, LT = BE - 1, DR = 2, LR = 2654435761, HR = 2246822519;
function rotl(t, e) { return ((t << e) | (t >>> (32 - e))) >>> 0; }
function imul(t, e) { return Math.imul(t, e) >>> 0; }
function ye(t) {
  t[0] = (t[0] + t[1]) >>> 0; t[3] = rotl(t[3] ^ t[0], 16);
  t[2] = (t[2] + t[3]) >>> 0; t[1] = rotl(t[1] ^ t[2], 12);
  t[0] = (t[0] + t[1]) >>> 0; t[3] = rotl(t[3] ^ t[0], 8);
  t[2] = (t[2] + t[3]) >>> 0; t[1] = rotl(t[1] ^ t[2], 7);
}
function gr(data) {
  const e = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762]);
  for (let i = 0; i < data.length; i++) { e[0] = (e[0] + data[i]) >>> 0; e[0] = rotl(e[0], 7); ye(e); }
  for (let i = 0; i < 8; i++) ye(e);
  const r = new Uint32Array(BE);
  for (let i = 0; i < BE; i++) { ye(e); r[i] = (e[0] ^ e[2]) >>> 0; }
  for (let i = 0; i < DR; i++) for (let s = 0; s < BE; s++) {
    const a = r[s] & LT; let c = (r[s] + r[a]) >>> 0;
    c = rotl(c, 13); c = (c ^ imul(r[(s + 1) & LT], LR)) >>> 0;
    r[s] = c; e[0] = (e[0] ^ c) >>> 0; ye(e);
  }
  const n = new Uint32Array(8), o = BE / 8;
  for (let i = 0; i < 8; i++) {
    ye(e); let s = e[0]; const base = i * o;
    for (let c = 0; c < o; c++) { const d = r[base + c]; s = (s + d) >>> 0; s = rotl(s, 5); s = (s ^ imul(d, HR)) >>> 0; }
    n[i] = (s ^ e[2]) >>> 0;
  }
  return n;
}
function wr(hash) {
  let e = 0;
  for (let r = 0; r < hash.length; r++) { const n = hash[r]; if (n === 0) { e += 32; continue; } return e + Math.clz32(n); }
  return e;
}
function yr(str) { const e = new Uint8Array(str.length); for (let r = 0; r < str.length; r++) e[r] = str.charCodeAt(r) & 255; return e; }
async function solvePow(prefix, difficulty, timeoutMs = 20000) {
  if (difficulty <= 0) return '0';
  const o = prefix + ':', start = Date.now(); let s = 0; const batch = 1024;
  for (;;) {
    for (let c = 0; c < batch; c++) { const d = gr(yr(o + s)); if (wr(d) >= difficulty) return String(s); s++; }
    if (Date.now() - start > timeoutMs) return null;
    await new Promise(resolve => setImmediate(resolve));
  }
}
module.exports = { solvePow, gr, wr, yr };

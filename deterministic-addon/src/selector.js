const TAGS = new Set(['szinkronos','feliratos','magyar','hd','fullhd','bluray','webrip']);
function normalizeTitle(value, stripYear) {
  let s = String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, ' ').trim();
  const words = s ? s.split(' ') : [];
  while (words.length && TAGS.has(words[words.length - 1])) words.pop();
  if (stripYear && words.length && words[words.length - 1] === String(stripYear)) words.pop();
  return words.join(' ');
}
function selectCandidate(request, candidates) {
  const titles = new Set((request.titles || []).map(t => normalizeTitle(t)));
  const accepted = [];
  const rejected = [];
  for (const c of candidates || []) {
    const reasons = [];
    if (!(c.titles || []).some(t => titles.has(normalizeTitle(t, request.year)))) reasons.push('title');
    if (c.year !== request.year) reasons.push('year');
    if (c.type !== request.type) reasons.push('type');
    if (request.type === 'series') {
      if (c.season !== request.season) reasons.push('season');
      if (c.episode !== request.episode) reasons.push('episode');
    }
    if (request.externalId && c.externalId && c.externalId !== request.externalId) reasons.push('externalId');
    if (reasons.length) rejected.push({ id: c.id, reasons }); else accepted.push(c);
  }
  return { accepted: accepted.length === 1 ? accepted[0] : null, ambiguous: accepted.length > 1, rejected };
}
module.exports = { normalizeTitle, selectCandidate };

'use strict';
function formatStreamTitle(candidate, verification) {
  const original = candidate && candidate.stream && typeof candidate.stream.title === 'string' ? candidate.stream.title : '';
  const pageTitle = candidate && candidate.sourcePage && candidate.sourcePage.title;
  const firstLine = pageTitle || original.split(/\r?\n/, 1)[0] || (candidate && candidate.embed && candidate.embed.title) || '';
  const remainder = original.split(/\r?\n/).slice(1).filter(Boolean);
  const warningLines = verification && Array.isArray(verification.warnings) ? verification.warnings : [];
  return [firstLine, ...remainder.filter(line => !warningLines.includes(line)), ...warningLines].filter(Boolean).join('\n');
}
module.exports = { formatStreamTitle };

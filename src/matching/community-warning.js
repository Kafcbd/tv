'use strict';
function shouldWarnCommunityUpload(stream = {}) {
  const details = stream.matchDetails || {};
  const warnings = Array.isArray(details.warnings) ? details.warnings : [];
  const titleMismatch = warnings.some(value => /c[ií]m.{0,30}elt[eé]r|elt[eé]r.{0,30}c[ií]m|mismatch|contradict/i.test(String(value)));
  if (titleMismatch || stream.yearVerified === false) return true;
  const score = Number(stream.matchScore ?? details.score);
  return !Number.isFinite(score) || score < 95;
}
module.exports = { shouldWarnCommunityUpload };

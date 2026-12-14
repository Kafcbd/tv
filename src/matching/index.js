'use strict';
const { normalizeCandidate } = require('./candidate');
const { verifyCandidate, normalizeEmbedTitleForComparison } = require('./verify');
const { scoreMatch } = require('./score');
const { formatStreamTitle } = require('../formatters/stream-title');

function scoreCandidate(meta, candidate) {
  const pageTitle = candidate.sourcePage && candidate.sourcePage.title
    ? candidate.sourcePage.title
        .replace(/\bS\d{1,2}\s*E\d{1,3}\b|\b\d{1,2}\.?\s*évad\s*\d{1,3}\.?\s*rész\b/gi, ' ')
        .replace(/\s+/g, ' ').trim()
    : '';
  const scoringStream = candidate.sourcePage
    ? { ...candidate.stream, title: pageTitle, name: pageTitle }
    : candidate.stream;
  return scoreMatch(meta, scoringStream);
}

function processCandidates(meta, streams, options = {}) {
  if (!Array.isArray(streams)) return [];
  const minScore = Number.isFinite(options.minScore) ? options.minScore : 65;
  const showScore = options.showScore !== false;
  return streams.map((raw, index) => {
    const candidate = normalizeCandidate(meta, raw);
    const score = scoreCandidate(meta, candidate);
    const embedScore = scoreMatch(meta, {
      title: normalizeEmbedTitleForComparison(candidate.embed && candidate.embed.title),
      source: candidate.stream.source,
      yearVerified: candidate.stream.yearVerified
    });
    const verification = verifyCandidate(candidate, score.titleScore, embedScore.titleScore);
    return { raw, candidate, score, verification, index };
  }).filter(item => item.verification.accepted && item.score.score >= minScore)
    .sort((a, b) => b.score.score - a.score.score || a.index - b.index)
    .map(({ raw, candidate, score, verification }) => {
      const output = {
        ...raw,
        ...(showScore ? { matchScore: score.score } : {}),
        matchDetails: { ...score, ...verification }
      };
      // Candidate provenance is internal and must not leak into Stremio/Nuvio stream payloads.
      delete output.sourcePage;
      delete output.page;
      delete output.embed;
      delete output.embedTitle;
      delete output.embedUrl;
      delete output.cacheKey;
      if (candidate.sourcePage && candidate.sourcePage.verified) output.title = formatStreamTitle(candidate, verification);
      if (showScore && (output.name || output.title)) {
        output.name = '[' + score.score + '%] ' + String(output.name || output.title).split(/\r?\n/, 1)[0];
      }
      return output;
    });
}

function rankStreams(meta, streams, options = {}) {
  return processCandidates(meta, streams, options);
}

module.exports = { rankStreams, processCandidates, scoreCandidate, normalizeEmbedTitleForComparison };

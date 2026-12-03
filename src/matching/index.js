
const { scoreMatch } = require("./score");

function rankStreams(meta, streams, options = {}) {
  if (!Array.isArray(streams)) {
    return [];
  }

  const minScore = Number.isFinite(options.minScore)
    ? options.minScore
    : 65;

  const showScore = options.showScore !== false;

  const ranked = streams.map((stream, index) => {
    const result = scoreMatch(meta, stream);

    const scoreLabel = showScore ? `[${result.score}%] ` : "";

    return {
      ...stream,
      ...(showScore ? { matchScore: result.score } : {}),
      ...(showScore && (stream.name || stream.title)
        ? {
            name: `${scoreLabel}${String(stream.name || stream.title).split(/\\r?\\n/, 1)[0]}`
          }
        : {}),
      matchDetails: result,
      originalIndex: index
    };
  });

  return ranked
    .filter(item => item.matchDetails.score >= minScore)
    .sort((a, b) => {
      return (
        b.matchDetails.score - a.matchDetails.score ||
        a.originalIndex - b.originalIndex
      );
    })
    .map(({ originalIndex, ...stream }) => stream);
}

module.exports = {
  rankStreams
};

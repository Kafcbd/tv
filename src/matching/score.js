
const { normalizeText } = require("./normalize");

function levenshteinDistance(a, b) {
  const matrix = Array.from(
    { length: b.length + 1 },
    (_, i) => [i]
  );

  for (let j = 0; j <= a.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      const cost = a[j - 1] === b[i - 1] ? 0 : 1;

      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }

  return matrix[b.length][a.length];
}

function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;

  return 1 -
    levenshteinDistance(a, b) / Math.max(a.length, b.length);
}

function tokenSimilarity(a, b) {
  const wordsA = new Set(a.split(" ").filter(Boolean));
  const wordsB = new Set(b.split(" ").filter(Boolean));

  if (!wordsA.size || !wordsB.size) return 0;

  const common = [...wordsA].filter(word => wordsB.has(word)).length;

  return (2 * common) / (wordsA.size + wordsB.size);
}

function cleanStreamTitle(value) {
  return String(value || "")
    .replace(/⚠️/g, "")
    .replace(/\[Lehet nem jó a videó!\]/gi, "")
    .replace(/FIGYELEM:.*$/gim, "")
    .replace(/Közösségi feltöltés.*$/gim, "")
    .trim();
}

function compareTitles(a, b) {
  const titleA = normalizeText(a);
  const titleB = normalizeText(b);

  if (!titleA || !titleB) return 0;

  return Math.max(
    similarity(titleA, titleB),
    tokenSimilarity(titleA, titleB)
  );
}

function scoreMatch(meta, stream) {
  meta = meta || {};
  stream = stream || {};

  const metadataTitles = [
    meta.hungarianTitle,
    meta.englishTitle
  ].filter(Boolean);

  const streamTitles = [
    cleanStreamTitle(stream.title),
    cleanStreamTitle(stream.name)
  ].filter(Boolean);

  if (!metadataTitles.length || !streamTitles.length) {
    return {
      score: 0,
      titleScore: 0,
      yearScore: null,
      matched: false
    };
  }

  let bestTitleScore = 0;

  for (const metadataTitle of metadataTitles) {
    for (const streamTitle of streamTitles) {
      bestTitleScore = Math.max(
        bestTitleScore,
        compareTitles(metadataTitle, streamTitle)
      );
    }
  }

  const titleScore = Math.round(bestTitleScore * 100);

  // Keep title and verification evidence on the same 100-point scale.
  // An unverified stream receives the title component only (max 85 points);
  // a positively verified stream receives the remaining 15-point bonus.
  const score = Math.round(
    titleScore * 0.85 + (stream.yearVerified === true ? 15 : 0)
  );

  return {
    score,
    titleScore,
    yearScore: stream.yearVerified === true
      ? 100
      : stream.yearVerified === false
        ? 0
        : null,
    matched: score >= 65
  };
}

module.exports = {
  scoreMatch,
  compareTitles,
  levenshteinDistance
};

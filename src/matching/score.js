
const { normalizeText, normalizeYear } = require("./normalize");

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
  const firstLine = String(value || "").split(/\r?\n/, 1)[0];

  return firstLine
    .replace(/⚠️/g, "")
    .replace(/\[Lehet nem jó a videó!\]/gi, "")
    .replace(/\s*[•|]\s*.*$/g, "")
    .replace(/\s*\[(?:\d{3,4}p|HD|FULL HD)\]\s*/gi, " ")
    .replace(/\bS\d{1,2}\s*E\d{1,3}\b/gi, " ")
    .replace(/\b\d{1,2}\s*[xX]\s*\d{1,3}\b/g, " ")
    .replace(/\b\d{1,2}\.?\s*évad\s*\d{1,3}\.?\s*rész\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const RELEASE_SUFFIX_TOKENS = new Set([
  "480p", "720p", "1080p", "2160p", "4k", "8k",
  "uhd", "hd", "fhd", "sd",
  "bluray", "brrip", "bdrip", "webrip", "web",
  "webdl", "hdtv", "dvdrip", "remux",
  "x264", "x265", "h264", "h265", "hevc",
  "aac", "ac3", "dts", "proper", "repack",
  "extended", "unrated", "remastered",
  "multi", "dubbed", "subbed", "hdr", "dv",
  "10bit", "8bit",
  "hun", "szinkron", "szinkronos", "magyar",
  "felirat", "feliratos", "hunsub", "eng", "engsub"
]);

function splitTitleVariants(value) {
  const variants = String(value || "").split("/");

  return [...new Set(
    variants
      .map(part => normalizeText(part))
      .filter(Boolean)
  )];
}

function hasReleaseTitleMatch(target, candidate) {
  const targetWords = normalizeText(target).split(" ").filter(Boolean);
  const candidateWords = normalizeText(candidate).split(" ").filter(Boolean);

  if (!targetWords.length || candidateWords.length < targetWords.length) {
    return false;
  }

  for (let start = 0; start <= candidateWords.length - targetWords.length; start++) {
    const matches = targetWords.every(
      (word, index) => candidateWords[start + index] === word
    );
    if (!matches) continue;

    const suffix = candidateWords.slice(start + targetWords.length);
    const suffixIsMetadata = suffix.every((word, index) =>
      /^\d{4}$/.test(word) ||
      (index === 1 && /^\d{4}$/.test(suffix[0]) && /^\d$/.test(word)) ||
      /^\d{3,4}p$/.test(word) ||
      RELEASE_SUFFIX_TOKENS.has(word) ||
      /^\d{1,2}bit$/.test(word)
    );

    if (suffixIsMetadata) return true;
  }

  return false;
}

function hasNonMetadataTitleContinuation(target, candidate) {
  const targetWords = normalizeText(target).split(" ").filter(Boolean);
  const candidateWords = normalizeText(candidate).split(" ").filter(Boolean);

  if (
    candidateWords.length <= targetWords.length ||
    !targetWords.every((word, index) => candidateWords[index] === word)
  ) {
    return false;
  }

  const nextWord = candidateWords[targetWords.length];

  return !(
    /^\d{4}$/.test(nextWord) ||
    /^\d{3,4}p$/.test(nextWord) ||
    RELEASE_SUFFIX_TOKENS.has(nextWord) ||
    /^\d{1,2}bit$/.test(nextWord)
  );
}

function compareTitles(a, b) {
  const variantsA = splitTitleVariants(a);
  const variantsB = splitTitleVariants(b);

  if (!variantsA.length || !variantsB.length) return 0;

  for (const titleA of variantsA) {
    for (const titleB of variantsB) {
      if (
        hasReleaseTitleMatch(titleA, titleB) ||
        hasReleaseTitleMatch(titleB, titleA)
      ) {
        return 1;
      }
    }
  }

  const scores = variantsA.flatMap(titleA =>
    variantsB.map(titleB => {
      if (
        hasNonMetadataTitleContinuation(titleA, titleB) ||
        hasNonMetadataTitleContinuation(titleB, titleA)
      ) {
        return 0;
      }

      return Math.max(
        similarity(titleA, titleB),
        tokenSimilarity(titleA, titleB)
      );
    })
  );

  return Math.max(...scores);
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

  // Videa/Indavideo uploads often prepend channel labels or append release tags
  // between the exact title and year. Their scrapers already verify title,
  // runtime and the requested release year; retain that verified evidence.
  const uploadSource = String(stream.source || '').toLowerCase();
  const targetYear = normalizeYear(meta.year);
  if (!meta.season && targetYear && stream.yearVerified === true &&
      (uploadSource === 'videa' || uploadSource === 'indavideo')) {
    const candidateWords = new Set(streamTitles.flatMap(title => normalizeText(title).split(' ')).filter(Boolean));
    const hasExactYear = candidateWords.has(String(targetYear));
    const hasTitle = metadataTitles.some(title => {
      const words = normalizeText(title).split(' ').filter(Boolean);
      return words.length > 0 && words.every(word => candidateWords.has(word));
    });
    if (hasExactYear && hasTitle) bestTitleScore = Math.max(bestTitleScore, 0.85);
  }

  const titleScore = Math.round(bestTitleScore * 100);

  // Verification may improve an imperfect title match, but never exceed 100.
  // Exact title matches already have the maximum score.
  const hasVerifiedMovieYear = Boolean(
    targetYear &&
    !meta.season &&
    stream.yearVerified === true
  );

  const score = hasVerifiedMovieYear
    ? Math.round(Math.min(100, titleScore * 0.85 + 15))
    : titleScore;

  return {
    score,
    titleScore,
    yearScore: !targetYear || meta.season
      ? null
      : stream.yearVerified === true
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

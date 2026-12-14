function normalizeText(value) {
  if (typeof value !== "string") {
    return "";
  }

  return value
    // Remove bracketed resolution labels before punctuation and slash normalization.
    .replace(/[\[(]\s*(?:4k|8k|2160p|1080p|720p|480p|360p|240p|uhd|fhd|full\s*hd|hd|sd)\s*[\])]/gi, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\//g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeYear(value) {
  const year = Number(value);

  if (!Number.isInteger(year) || year < 1888 || year > new Date().getFullYear() + 2) {
    return null;
  }

  return year;
}

module.exports = {
  normalizeText,
  normalizeYear
};

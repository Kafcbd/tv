function normalizeText(value) {
  if (typeof value !== "string") {
    return "";
  }

  return value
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

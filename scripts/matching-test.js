
const assert = require("node:assert/strict");

const { normalizeText, normalizeYear } = require("../src/matching/normalize");
const { scoreMatch } = require("../src/matching/score");
const { rankStreams } = require("../src/matching");

let passed = 0;

function test(name, callback) {
  try {
    callback();
    console.log("OK:", name);
    passed++;
  } catch (error) {
    console.error("HIBA:", name);
    console.error(error.message);
    process.exitCode = 1;
  }
}

test("Ékezetek normalizálása", () => {
  assert.equal(normalizeText("Árnyék"), "arnyek");
});

test("Érvényes évszám", () => {
  assert.equal(normalizeYear(2024), 2024);
});

test("Érvénytelen évszám", () => {
  assert.equal(normalizeYear(1500), null);
});

test("Pontos magyar cím", () => {
  const result = scoreMatch(
    { hungarianTitle: "A sötét lovag", year: 2008 },
    { title: "A sötét lovag", yearVerified: true }
  );

  assert.ok(result.score >= 90);
});

test("Angol cím egyezése", () => {
  const result = scoreMatch(
    { englishTitle: "The Dark Knight" },
    { title: "The Dark Knight" }
  );

  assert.equal(result.score, 100);
});

test("Üres cím nem lehet egyezés", () => {
  const result = scoreMatch(
    { hungarianTitle: "A sötét lovag" },
    { title: "" }
  );

  assert.equal(result.score, 0);
});

test("Ellenőrzött évszám előnyt ad", () => {
  const meta = { hungarianTitle: "A sötét lovag", year: 2008 };

  const verified = scoreMatch(meta, {
    title: "A sötét lovag film",
    yearVerified: true
  });

  const unverified = scoreMatch(meta, {
    title: "A sötét lovag film"
  });

  assert.ok(verified.score > unverified.score);
});

test("Forrásleírás nem rontja le a cím egyezését", () => {
  const result = scoreMatch(
    { hungarianTitle: "A sötét lovag" },
    { title: "A sötét lovag\n🇭🇺 Videa.hu • 1080p • Teljes film" }
  );

  assert.equal(result.score, 100);
});

test("A teljesen más cím kiesik balanced szűrésnél", () => {
  const results = rankStreams(
    { hungarianTitle: "A sötét lovag" },
    [
      { title: "A sötét lovag" },
      { title: "Másik, teljesen eltérő film" }
    ],
    { minScore: 65 }
  );

  assert.equal(results.length, 1);
  assert.equal(results[0].matchScore, 100);
});

test("Hiányzó cél évszámnál nincs évbónusz", () => {
  const result = scoreMatch(
    { hungarianTitle: "A sötét lovag" },
    { title: "A sötét lovag", yearVerified: true }
  );

  assert.equal(result.score, 100);
  assert.equal(result.yearScore, null);
});

test("Rangsorolás pontszám szerint", () => {
  const results = rankStreams(
    { hungarianTitle: "A sötét lovag" },
    [
      { title: "A sötét lovag", name: "A sötét lovag" },
      { title: "Teljesen más film", name: "Másik film" }
    ],
    { minScore: 0 }
  );

  assert.ok(
    results[0].matchScore >= results[1].matchScore
  );
  assert.match(results[0].name, /^\[100%\] /);
});

test("Hosszú release-névben felismeri a pontos filmcímet", () => {
  const result = scoreMatch(
    { englishTitle: "The Matrix", year: 1999 },
    { title: "Filmvilág2 The Matrix 1999 2160p 4K BluRay x265" }
  );
  assert.equal(result.score, 100);
});

test("A Matrix Reloaded nem egyezik a Matrix címmel", () => {
  const result = scoreMatch(
    { englishTitle: "The Matrix", year: 1999 },
    { title: "The Matrix Reloaded 2003 1080p BluRay" }
  );
  assert.ok(result.score < 65);
});

test("A Matrix Revolutions nem egyezik a Matrix címmel", () => {
  const result = scoreMatch(
    { englishTitle: "The Matrix", year: 1999 },
    { title: "The Matrix Revolutions 2003 1080p BluRay" }
  );
  assert.ok(result.score < 65);
});

test("A pontos release-cím rangsorolásnál is átmegy a küszöbön", () => {
  const results = rankStreams(
    { englishTitle: "The Matrix", year: 1999 },
    [
      { title: "Filmvilág2 The Matrix 1999 2160p 4K BluRay x265" },
      { title: "The Matrix Reloaded 2003 1080p BluRay" },
      { title: "The Matrix Revolutions 2003 1080p BluRay" }
    ],
    { minScore: 65 }
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].matchScore, 100);
});

test("A magyar HUN és szinkron release-címkék megengedettek", () => {
  for (const title of [
    "Filmvilág2 The Matrix 1999 1080p HUN",
    "Filmvilág2 The Matrix 1999 1080p Hun Szinkron"
  ]) {
    const result = scoreMatch(
      { englishTitle: "The Matrix", year: 1999 },
      { title }
    );
    assert.equal(result.score, 100);
  }
});

test("A magyar felirat- és angol release-címkék megengedettek", () => {
  const result = scoreMatch(
    { englishTitle: "The Matrix", year: 1999 },
    { title: "The Matrix 1999 1080p Magyar Feliratos EngSub" }
  );
  assert.equal(result.score, 100);
});

test("Zárójeles minőségjelölések eltűnnek a címnormalizálásból", () => {
  for (const marker of ["(4K)", "(2160p)", "(1080p)", "(FHD)"]) {
    assert.equal(normalizeText(`Mátrix/The Matrix/ ${marker}`), "matrix the matrix");
  }
});

test("Perjeles magyar és angol címváltozatok egyeznek", () => {
  for (const target of ["Mátrix", "The Matrix"]) {
    const result = scoreMatch({ hungarianTitle: target }, { title: "Mátrix/The Matrix/ (4K)" });
    assert.equal(result.score, 100);
  }
});

test("A perjeles folytatáscím nem egyezik az első filmmel", () => {
  const result = scoreMatch({ hungarianTitle: "Mátrix" }, { title: "Mátrix – Újratöltve/The Matrix Reloaded/ (4K)" });
  assert.ok(result.score < 65);
});

test("Az évszám utáni egyjegyű zajszám megengedett", () => {
  const result = scoreMatch({ hungarianTitle: "Mátrix", year: 1999 }, { title: "Mátrix 1999 4" });
  assert.equal(result.score, 100);
});

test("A közvetlen folytatásszám továbbra sem release-metaadat", () => {
  const result = scoreMatch({ englishTitle: "Toy Story" }, { title: "Toy Story 4" });
  assert.ok(result.score < 65);
});

console.log(`\nSikeres tesztek: ${passed}/22`);

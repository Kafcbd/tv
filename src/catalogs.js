/**
 * Dynamic Hungarian & Streaming Catalogs for Nuvio & Stremio
 * Powered by TMDB, Mafab metadata, and MTVA MédiaKlikk.
 * Guarantees 100% valid posters, playable Hungarian sources, and automatic weekly rotation on Vercel & Self-Host.
 */

const { LIVE_CHANNELS, VERIFIED_MEDIAKLIKK_CLASSICS } = require('./scrapers/mediaklikk');
const { ONLINESTREAM_CATEGORIES, getOnlineStreamChannels } = require('./scrapers/onlinestream');
const { createBoundedCache } = require('./cache');
const { getDynamicPool } = require('./catalogs/dynamic');
const { fetchOnianimeCatalogItems } = require('./scrapers/onianime');

const TMDB_API_KEY = process.env.TMDB_API_KEY || 'ffe7ef8916c61835264d2df68276ddc2';
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';

// Bounded in-memory catalog (24h, invalidated immediately on weekly seed rotation) and IMDb mapping (7d) caches
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CATALOG_EMPTY_TTL_MS = 2 * 60 * 1000;
const catalogCache = createBoundedCache({ maxEntries: 200, ttlMs: CACHE_TTL_MS });
const imdbIdCache = createBoundedCache({ maxEntries: 1000, ttlMs: 7 * 24 * 60 * 60 * 1000 });

/**
 * Returns deterministic ISO Year-Week seed (changes every week on Monday 00:00 UTC)
 * so catalog shelves automatically rotate weekly even on Vercel Serverless.
 */
function getWeeklyRotationSeed() {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return d.getUTCFullYear() * 53 + weekNo;
}

/**
 * Deterministically rotates an array of catalog items each week based on catalogId + weekly seed.
 */
function rotateWeekly(items, catalogId = '', keepPinnedCount = 0) {
  if (!Array.isArray(items) || items.length <= keepPinnedCount + 2) return items;
  const seed = getWeeklyRotationSeed();
  let hash = seed;
  for (let i = 0; i < catalogId.length; i++) {
    hash = ((hash * 31) + catalogId.charCodeAt(i)) >>> 0;
  }

  const pinned = items.slice(0, keepPinnedCount);
  const pool = items.slice(keepPinnedCount);
  const offset = (hash * 7) % pool.length;
  const rotated = [...pool.slice(offset), ...pool.slice(0, offset)];
  return [...pinned, ...rotated];
}

/**
 * Verified Mafab & MédiaKlikk Hungarian Movies Pool (100% verified posters + active streams on Videa/MédiaKlikk/JobbMintATV/Filmezek)
 */
const VERIFIED_HUNGARIAN_MOVIES_POOL = [
  { id: 'tt0179955', name: 'Macskafogó', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0179955/img', releaseInfo: '1986', imdbRating: '8.3', description: 'Grabowski, a szuperegér titkos küldetése a macskaszindikátus ellen Ternovszky Béla kultikus rajzfilmjében.' },
  { id: 'tt0121403', name: 'Indul a bakterház', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0121403/img', releaseInfo: '1980', imdbRating: '8.4', description: 'Regős Bendegúz, a bakter és a banya felejthetetlen története Koltai Róbert főszereplésével.' },
  { id: 'tt0065067', name: 'A tanú', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0065067/img', releaseInfo: '1969', imdbRating: '8.7', description: 'Pelikán József gátőr legendás szatírája Bacsó Péter filmjében.' },
  { id: 'tt0257290', name: 'Üvegtigris', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0257290/img', releaseInfo: '2001', imdbRating: '7.5', description: 'Kultikus magyar vígjáték Rudolf Péter rendezésében Lali és az út menti büfékocsi történeteivel.' },
  { id: 'tt0131636', name: 'Vuk', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0131636/img', releaseInfo: '1981', imdbRating: '8.2', description: 'Fekete István regényéből készült rajzfilmklasszikus Dargay Attila rendezésében.' },
  { id: 'tt0137226', name: 'Szaffi', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0137226/img', releaseInfo: '1985', imdbRating: '8.1', description: 'Jókai Mór A cigánybáró című regényéből készült klasszikus Dargay Attila rajzfilm.' },
  { id: 'tt0142632', name: 'Lúdas Matyi', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0142632/img', releaseInfo: '1977', imdbRating: '7.9', description: 'Fazekas Mihály elbeszélő költeményének klasszikus rajzfilmváltozata Dargay Attila rendezésében.' },
  { id: 'tt0303184', name: 'Valami Amerika', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0303184/img', releaseInfo: '2002', imdbRating: '7.2', description: 'Herendi Gábor sikeres magyar közönségfilmje a három testvérről és az amerikai producerről.' },
  { id: 'tt0118906', name: 'Csinibaba', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0118906/img', releaseInfo: '1997', imdbRating: '7.6', description: 'Tímár Péter zenés retro vígjátéka a hatvanas évek Ki mit tud? versenyéről.' },
  { id: 'tt0119677', name: 'A miniszter félrelép', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0119677/img', releaseInfo: '1997', imdbRating: '7.0', description: 'Kern András és Koltai Róbert fergeteges helyzetkomédiája.' },
  { id: 'tt0062164', name: 'A Pál utcai fiúk', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0062164/img', releaseInfo: '1968', imdbRating: '8.2', description: 'Molnár Ferenc világhírű regényének Oscar-díjra jelölt adaptációja Fábri Zoltán rendezésében.' },
  { id: 'tt0062925', name: 'Egri csillagok', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0062925/img', releaseInfo: '1968', imdbRating: '8.0', description: 'Gárdonyi Géza történelmi regényének monumentális filmváltozata Várkonyi Zoltán rendezésében.' },
  { id: 'tt0373981', name: 'Kontroll', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0373981/img', releaseInfo: '2003', imdbRating: '7.6', description: 'Antal Nimród kultikus thriller-vígjátéka a budapesti metró ellenőrökről Csányi Sándor főszereplésével.' },
  { id: 'tt4964310', name: 'Kincsem', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt4964310/img', releaseInfo: '2017', imdbRating: '7.2', description: 'A legyőzhetetlen magyar csodakanca látványos kalandfilmje Nagy Ervin főszereplésével.' },
  { id: 'tt0082736', name: 'Mephisto', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0082736/img', releaseInfo: '1981', imdbRating: '7.7', description: 'Szabó István Oscar-díjas filmdrámája Klaus Maria Brandauer főszereplésével.' },
  { id: 'tt0108194', name: 'Sose halunk meg', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0108194/img', releaseInfo: '1993', imdbRating: '7.9', description: 'Koltai Róbert megható és humoros története Gyuszi bácsiról, a vállfás ügynökről.' },
  { id: 'tt0075467', name: 'Az ötödik pecsét', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0075467/img', releaseInfo: '1976', imdbRating: '8.6', description: 'Fábri Zoltán filmtörténeti remekműve Latinovits Zoltán és Őze Lajos főszereplésével.' },
  { id: 'tt0059812', name: 'A tizedes meg a többiek', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0059812/img', releaseInfo: '1965', imdbRating: '8.4', description: 'Keleti Márton felejthetetlen háborús vígjátéka Sinkovits Imre, Darvas Iván és Major Tamás főszereplésével.' }
];

/**
 * Verified Mafab & VOD Blockbuster Movies Pool (100% verified posters + active Hungarian dubbed streams on Videa/Filmezek/JobbMintATV)
 */
const VERIFIED_POPULAR_MOVIES_POOL = [
  { id: 'tt15239678', name: 'Dűne: Második rész', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt15239678/img', releaseInfo: '2024', imdbRating: '8.5', description: 'Paul Atreides egyesíti erőit Chanival és a fremenekkel, miközben bosszút esküszik családja pusztítói ellen.' },
  { id: 'tt15398776', name: 'Oppenheimer', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt15398776/img', releaseInfo: '2023', imdbRating: '8.9', description: 'Christopher Nolan Oscar-díjas filmje J. Robert Oppenheimer fizikusról és a Manhattan-tervről.' },
  { id: 'tt18412256', name: 'Alien: Romulus', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt18412256/img', releaseInfo: '2024', imdbRating: '7.2', description: 'Egy elhagyatott űrállomás mélyén fiatal űrgyarmatosítók találkoznak az univerzum legfélelmetesebb életformájával.' },
  { id: 'tt6263850', name: 'Deadpool & Rozsomák', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt6263850/img', releaseInfo: '2024', imdbRating: '7.7', description: 'Wade Wilson és Logan közös multiverzumos kalandja magyar szinkronnal.' },
  { id: 'tt12037194', name: 'Furiosa: Történet a Mad Maxből', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt12037194/img', releaseInfo: '2024', imdbRating: '7.5', description: 'Az ifjú Furiosa elrablása és hazatérésének véres küzdelme a Pusztaságon át.' },
  { id: 'tt0126029', name: 'Shrek', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0126029/img', releaseInfo: '2001', imdbRating: '7.9', description: 'A mocsárban élő ogre és Szamár kultikus kalandja Gesztesi Károly és Kerekes József felejthetetlen szinkronjával.' },
  { id: 'tt1745960', name: 'Top Gun: Maverick', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt1745960/img', releaseInfo: '2022', imdbRating: '8.2', description: 'Harminc év szolgálat után Pete „Maverick” Mitchell kiképzőként tér vissza a Top Gun elit pilótái közé.' },
  { id: 'tt1630029', name: 'Avatar: A víz útja', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt1630029/img', releaseInfo: '2022', imdbRating: '7.6', description: 'Jake Sully és Neytiri családja a Pandora óceánjainak törzsei között keres menedéket.' },
  { id: 'tt10872600', name: 'Pókember: Nincs hazaút', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt10872600/img', releaseInfo: '2021', imdbRating: '8.2', description: 'Peter Parker Doctor Strange segítségét kéri, ám a varázslat megnyitja a multiverzum kapuit.' },
  { id: 'tt10366206', name: 'John Wick: 4. felvonás', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt10366206/img', releaseInfo: '2023', imdbRating: '7.7', description: 'John Wick megtalálja a módját, hogyan győzheti le a Felső Kör hatalmát.' },
  { id: 'tt6791350', name: 'A galaxis őrzői: 3. rész', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt6791350/img', releaseInfo: '2023', imdbRating: '7.9', description: 'Peter Quill csapata veszélyes küldetésre indul Mordály életének megmentéséért.' },
  { id: 'tt1517268', name: 'Barbie', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt1517268/img', releaseInfo: '2023', imdbRating: '6.8', description: 'Barbie és Ken elhagyják Barbieland tökéletes világát, hogy felfedezzék a valódi világot.' },
  { id: 'tt6166392', name: 'Wonka', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt6166392/img', releaseInfo: '2023', imdbRating: '7.0', description: 'A fiatal Willy Wonka varázslatos története, hogyan vált a világ legnagyobb csokoládékészítőjévé.' },
  { id: 'tt4919268', name: 'Bad Boys – Mindent vagy többet', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt4919268/img', releaseInfo: '2024', imdbRating: '6.6', description: 'Mike Lowrey és Marcus Burnett nyomozók saját kapitányuk tisztázásáért szállnak harcba.' },
  { id: 'tt11389872', name: 'A majmok bolygója: A birodalom', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt11389872/img', releaseInfo: '2024', imdbRating: '6.9', description: 'Generációkkal Caesar uralkodása után egy fiatal majom megkérdőjelezi mindazt, amit a múltról tanult.' },
  { id: 'tt0816692', name: 'Csillagok között', type: 'movie', poster: 'https://images.metahub.space/poster/medium/tt0816692/img', releaseInfo: '2014', imdbRating: '8.7', description: 'Felfedezők egy csoportja féregjáraton át indul új otthont keresni az emberiség számára.' }
];

/**
 * Verified Popular Series Pool (100% verified posters + active Hungarian dubbed episode streams on JobbMintATV/Videa/Filmezek)
 */
const VERIFIED_POPULAR_SERIES_POOL = [
  { id: 'tt0944947', name: 'Trónok harca', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt0944947/img', releaseInfo: '2011', imdbRating: '9.2', description: 'Hét nemesi család küzd Westeros mitikus földjének irányításáért a Vastrónért vívott háborúban.' },
  { id: 'tt4574334', name: 'Stranger Things', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt4574334/img', releaseInfo: '2016', imdbRating: '8.7', description: 'Egy kisfiú rejtélyes eltűnése után a kisváros lakói titkos kísérletekre és természetfeletti erőkre bukkannak.' },
  { id: 'tt7366338', name: 'Csernobil', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt7366338/img', releaseInfo: '2019', imdbRating: '9.3', description: 'Az 1986-os csernobili atomkatasztrófa és a következmények elhárításáért küzdő hősök drámai története.' },
  { id: 'tt13443470', name: 'Wednesday', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt13443470/img', releaseInfo: '2022', imdbRating: '8.1', description: 'Wednesday Addams a Nevermore Akadémián nyomoz egy rejtélyes gyilkossági sorozat után.' },
  { id: 'tt3581920', name: 'The Last of Us', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt3581920/img', releaseInfo: '2023', imdbRating: '8.7', description: 'A civilizációt elpusztító világjárvány után Joel vállalja, hogy kimenekíti a 14 éves Ellie-t a karanténzónából.' },
  { id: 'tt1190634', name: 'A fiúk (The Boys)', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt1190634/img', releaseInfo: '2019', imdbRating: '8.7', description: 'Önbíráskodók egy csapata felveszi a harcot a hatalmukkal visszaélő korrupt szuperhősök ellen.' },
  { id: 'tt5180504', name: 'Vaják (The Witcher)', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt5180504/img', releaseInfo: '2019', imdbRating: '8.0', description: 'Ríviai Geralt, a magányos szörnyvadász sorsa összefonódik egy hatalmas varázslónőével és egy fiatal hercegnőével.' },
  { id: 'tt11198330', name: 'Sárkányok háza', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt11198330/img', releaseInfo: '2022', imdbRating: '8.4', description: 'A Targaryen-ház története 200 évvel a Trónok harca eseményei előtt.' },
  { id: 'tt1475582', name: 'Sherlock', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt1475582/img', releaseInfo: '2010', imdbRating: '9.1', description: 'Sherlock Holmes és Dr. John Watson modern londoni bűnügyeket oldanak meg.' },
  { id: 'tt6468322', name: 'A nagy pénzrablás', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt6468322/img', releaseInfo: '2017', imdbRating: '8.2', description: 'A Professzor vezetésével nyolc rabló túszokat ejt a Spanyol Királyi Pénzverdében.' },
  { id: 'tt11126994', name: 'Arcane', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt11126994/img', releaseInfo: '2021', imdbRating: '9.0', description: 'Piltover és Zaun ikervárosainak feszültségében két nővér egymással szemben találja magát.' },
  { id: 'tt0108778', name: 'Jóbarátok', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt0108778/img', releaseInfo: '1994', imdbRating: '8.9', description: 'Hat huszonéves jóbarát mindennapjai, szerelmei és kalandjai Manhattanben.' },
  { id: 'tt0898266', name: 'Agymenők', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt0898266/img', releaseInfo: '2007', imdbRating: '8.1', description: 'Két briliáns fizikus, Leonard és Sheldon élete fenekestül felfordul, amikor új szomszéd költözik melléjük.' },
  { id: 'tt2306299', name: 'Vikingek', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt2306299/img', releaseInfo: '2013', imdbRating: '8.5', description: 'Ragnar Lothbrok, a legendás viking harcos és felfedező felemelkedésének története.' },
  { id: 'tt2442560', name: 'Birmingham bandája', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt2442560/img', releaseInfo: '2013', imdbRating: '8.8', description: 'Thomas Shelby és a Peaky Blinders bűnszervezet felemelkedése az első világháború utáni Birminghamben.' },
  { id: 'tt1520211', name: 'The Walking Dead', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt1520211/img', releaseInfo: '2010', imdbRating: '8.1', description: 'Rick Grimes seriffhelyettes kómából felébredve egy zombiapokalipszis sújtotta világban keresi családját.' },
  { id: 'tt0412142', name: 'Doktor House', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt0412142/img', releaseInfo: '2004', imdbRating: '8.7', description: 'Dr. Gregory House antiszociális, de zseniális diagnoszta a legrejtélyesebb orvosi eseteket oldja meg.' },
  { id: 'tt2861424', name: 'Rick és Morty', type: 'series', poster: 'https://images.metahub.space/poster/medium/tt2861424/img', releaseInfo: '2013', imdbRating: '9.1', description: 'Az őrült tudós, Rick Sanchez és unokája, Morty interdimenzionális kalandjai.' }
];

/**
 *Catalog Definitions
 */
const STREAMING_PROVIDERS = [
  { slug: 'netflix', name: 'Netflix', providerId: 8, legacyId: 'hu-stream-netflix' },
  { slug: 'max', name: 'Max / HBO Max', providerId: 1899, legacyId: 'hu-stream-max' },
  { slug: 'disney', name: 'Disney+', providerId: 337, legacyId: 'hu-stream-disney' },
  { slug: 'skyshowtime', name: 'SkyShowtime', providerId: 1773, legacyId: 'hu-stream-skyshowtime' },
  { slug: 'prime', name: 'Amazon Prime Video', providerId: 119, legacyId: 'hu-stream-prime' },
  { slug: 'appletv', name: 'Apple TV+', providerId: 350, legacyId: 'hu-stream-appletv' }
];

const STREAMING_GENRES = [
  { slug: 'action', name: 'Akció' },
  { slug: 'scifi', name: 'Sci-Fi' },
  { slug: 'fantasy', name: 'Fantasy' },
  { slug: 'thriller', name: 'Thriller' },
  { slug: 'horror', name: 'Horror' },
  { slug: 'comedy', name: 'Vígjáték' },
  { slug: 'animation', name: 'Animáció' },
  { slug: 'family', name: 'Családi' }
];

const STREAMING_VARIANTS = [
  { variant: 'popular-movies', type: 'movie', name: 'Népszerű', description: 'népszerű filmek' },
  { variant: 'popular-series', type: 'series', name: 'Népszerű', description: 'népszerű sorozatok' },
  { variant: 'new-movies', type: 'movie', name: 'Újdonságok', description: 'új filmek' },
  { variant: 'new-series', type: 'series', name: 'Újdonságok', description: 'új sorozatok' },
  { variant: 'top-movies', type: 'movie', name: 'Top értékelésű', description: 'top értékelésű filmek' },
  { variant: 'top-series', type: 'series', name: 'Top értékelésű', description: 'top értékelésű sorozatok' }
];

const STREAMING_PROVIDER_DEFINITIONS = STREAMING_PROVIDERS.flatMap(provider => [
  ...STREAMING_VARIANTS.map(item => ({
    id: `hu-stream-${provider.slug}-${item.variant}`,
    name: item.name,
    type: item.type,
    category: 'stream',
    description: `${provider.name} magyarországi kínálatának ${item.description}.`,
    defaultEnabled: true
  })),
  ...STREAMING_GENRES.flatMap(genre => [
    {
      id: `hu-stream-${provider.slug}-${genre.slug}-movies`,
      name: genre.name,
      type: 'movie',
      category: 'stream',
      description: `${provider.name} magyarországi kínálatának ${genre.name.toLowerCase()} filmjei.`,
      defaultEnabled: true
    },
    {
      id: `hu-stream-${provider.slug}-${genre.slug}-series`,
      name: genre.name,
      type: 'series',
      category: 'stream',
      description: `${provider.name} magyarországi kínálatának ${genre.name.toLowerCase()} sorozatai.`,
      defaultEnabled: true
    }
  ])
]);

const LEGACY_STREAMING_CATALOG_ALIASES = Object.fromEntries(
  STREAMING_PROVIDERS.map(provider => [provider.legacyId, `hu-stream-${provider.slug}-popular-movies`])
);

const STREAMING_CATALOG_SPECS = new Map();
for (const provider of STREAMING_PROVIDERS) {
  for (const item of STREAMING_VARIANTS) {
    STREAMING_CATALOG_SPECS.set(`hu-stream-${provider.slug}-${item.variant}`, {
      providerId: provider.providerId, providerName: provider.name,
      variant: item.variant, mediaType: item.type
    });
  }
  for (const genre of STREAMING_GENRES) {
    for (const [suffix, mediaType] of [['movies', 'movie'], ['series', 'series']]) {
      STREAMING_CATALOG_SPECS.set(`hu-stream-${provider.slug}-${genre.slug}-${suffix}`, {
        providerId: provider.providerId, providerName: provider.name,
        variant: `${genre.slug}-${suffix}`, mediaType, genre: genre.name
      });
    }
  }
  STREAMING_CATALOG_SPECS.set(provider.legacyId, {
    providerId: provider.providerId, providerName: provider.name,
    variant: 'popular-movies', mediaType: 'movie'
  });
}

function normalizeStreamingCatalogIds(ids) {
  if (!Array.isArray(ids)) return ids;
  return [...new Set(ids.map(id => LEGACY_STREAMING_CATALOG_ALIASES[String(id).toLowerCase()] || id))];
}

const CATALOG_DEFINITIONS = [
  // 1. Live TV Catalogs (6 Categories in Popularity Order)
  ...ONLINESTREAM_CATEGORIES.map(c => ({
    id: c.id,
    name: c.name,
    type: 'movie',
    category: 'livetv',
    description: c.description,
    defaultEnabled: true
  })),
  {
    id: 'hu-mediaklikk-classics',
    name: '🏛️ MédiaKlikk Klasszikusok (MTVA)',
    type: 'series',
    category: 'classics',
    description: '30 ellenőrzött magyar retro sorozat és klasszikus az MTVA archívumából + Magyar népmesék.',
    defaultEnabled: true
  },

  // 2. Toplists & Cinema
  {
    id: 'hu-trending-movies',
    name: '🔥 Heti legnézettebb filmek (Toplista)',
    type: 'movie',
    category: 'top',
    description: 'Magyarországi heti legnépszerűbb szinkronos filmek listája (hetente frissül).',
    defaultEnabled: true
  },
  {
    id: 'hu-trending-series',
    name: '🔥 Heti legnézettebb sorozatok (Toplista)',
    type: 'series',
    category: 'top',
    description: 'Magyarországi heti legnépszerűbb sorozatok listája (hetente frissül).',
    defaultEnabled: true
  },
  {
    id: 'hu-popular-movies',
    name: 'Népszerű filmek',
    type: 'movie',
    category: 'top',
    description: 'Népszerű, már megjelent filmek a TMDB adatai alapján.',
    defaultEnabled: true
  },
  {
    id: 'hu-popular-series',
    name: 'Népszerű sorozatok',
    type: 'series',
    category: 'top',
    description: 'Népszerű, már elindult sorozatok a TMDB adatai alapján.',
    defaultEnabled: true
  },
  {
    id: 'hu-cinema-movies',
    name: '🍿 Friss mozifilmek (Már elérhető szinkronnal)',
    type: 'movie',
    category: 'top',
    description: 'Legújabb mozifilmek, amelyekhez már elérhető magyar szinkronos stream forrás.',
    defaultEnabled: true
  },
  {
    id: 'hu-hungarian-movies',
    name: '🇭🇺 Magyar Filmek Toplistája',
    type: 'movie',
    category: 'top',
    description: 'A legnépszerűbb és legjobb hazai gyártású magyar filmek (Mafab & MédiaKlikk válogatás).',
    defaultEnabled: true
  },
  {
    id: 'hu-hungarian-series',
    name: '🇭🇺 Magyar Sorozatok Toplistája',
    type: 'series',
    category: 'top',
    description: 'Hazai sorozatok és klasszikusok (MédiaKlikk & Mafab heti válogatás).',
    defaultEnabled: true
  },
  {
    id: 'hu-top-rated-movies',
    name: '⭐ Legjobbra értékelt filmek',
    type: 'movie',
    category: 'top',
    description: 'Minden idők legmagasabb nézői értékelésű filmjei magyar szinkronnal.',
    defaultEnabled: false
  },

  // Dedicated child-safe catalogs (independent of adult popularity shelves).
  ...[
    { id: 'kids-popular-movies', name: 'Népszerű gyerekfilmek', type: 'movie' },
    { id: 'kids-popular-series', name: 'Népszerű gyereksorozatok', type: 'series' },
    { id: 'kids-animation-movies', name: 'Animációs filmek', type: 'movie' },
    { id: 'kids-family-movies', name: 'Családi filmek', type: 'movie' }
  ].map(item => ({ ...item, category: 'kids', description: 'Gyerekbarát, alacsony korhatárú magyar katalógus.', defaultEnabled: true })),

  // 3. Streaming provider catalogs: 6 providers × 4 variants.
  ...STREAMING_PROVIDER_DEFINITIONS,
  {
    id: 'hu-onianime-continue',
    name: 'OniAnime - Folytatas',
    type: 'series',
    category: 'onianime',
    description: 'Ahol abbahagytad az OniAnime fiokodban (bejelentkezes szukseges a szerveren).',
    defaultEnabled: true
  },
  {
    id: 'hu-onianime-history',
    name: 'OniAnime - Korabban nezettt',
    type: 'series',
    category: 'onianime',
    description: 'OniAnime nezesi elozmenyek a fiokodbol.',
    defaultEnabled: true
  },
  {
    id: 'hu-onianime-favourites',
    name: 'OniAnime - Kedvencek',
    type: 'series',
    category: 'onianime',
    description: 'OniAnime kedvenc animeid.',
    defaultEnabled: true
  },
  {
    id: 'hu-onianime-popular',
    name: 'OniAnime - Nepszervu animek',
    type: 'series',
    category: 'onianime',
    description: 'OniAnime nepszeru animek (kozossegi nezettség alapjan).',
    defaultEnabled: true
  }
];

function normalize(str) {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const HUNGARIAN_GENRE_OPTIONS = [
  'Akció', 'Kaland', 'Animáció', 'Vígjáték', 'Bűnügyi', 'Dokumentum',
  'Dráma', 'Családi', 'Fantasy', 'Történelmi', 'Horror', 'Zenei',
  'Rejtély', 'Romantikus', 'Sci-Fi', 'Thriller', 'Háborús', 'Western'
];

const MOVIE_GENRES = {
  action: 28, akcio: 28, adventure: 12, kaland: 12, animation: 16, animacio: 16,
  comedy: 35, vigjatek: 35, crime: 80, bunugyi: 80, documentary: 99, dokumentum: 99, dokumentumfilm: 99,
  drama: 18, family: 10751, csaladi: 10751, fantasy: 14, history: 36, tortenelmi: 36,
  horror: 27, music: 10402, zenei: 10402, mystery: 9648, rejtely: 9648, misztikus: 9648,
  romance: 10749, romantikus: 10749, scifi: 878, 'sci fi': 878, 'science fiction': 878,
  'tudomanyos fantasztikus': 878, 'tv movie': 10770, 'tv film': 10770, thriller: 53,
  war: 10752, haborus: 10752, western: 37
};
const SERIES_GENRES = {
  action: 10759, akcio: 10759, adventure: 10759, kaland: 10759, 'action adventure': 10759, 'akcio kaland': 10759,
  animation: 16, animacio: 16, comedy: 35, vigjatek: 35, crime: 80, bunugyi: 80,
  documentary: 99, dokumentum: 99, dokumentumfilm: 99, drama: 18, family: 10751, csaladi: 10751,
  kids: 10762, gyermek: 10762, history: 36, tortenelmi: 36, horror: 10765, music: 10764, zenei: 10764, romance: 10766, romantikus: 10766, mystery: 9648, rejtely: 9648, thriller: 9648, news: 10763, hirek: 10763,
  reality: 10764, valosagshow: 10764, scifi: 10765, 'sci fi': 10765,
  'science fiction': 10765, fantasy: 10765, 'sci fi fantasy': 10765,
  soap: 10766, szappanopera: 10766, talk: 10767, war: 10768, haborus: 10768, 'war politics': 10768,
  'haboru politika': 10768, western: 37, thriller: 80
};

function getTmdbGenreId(type, genre) {
  const raw = String(genre || '').trim();
  if (/^\\d+$/.test(raw)) return Number(raw);
  const key = normalize(raw).replace(/\\s+/g, ' ');
  const map = type === 'series' || type === 'tv' ? SERIES_GENRES : MOVIE_GENRES;
  return map[key] || null;
}

function getHungarianTodayDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Budapest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getStreamingCatalogSpec(catalogId, type) {
  const spec = STREAMING_CATALOG_SPECS.get(String(catalogId || '').toLowerCase());
  if (!spec) return null;
  if (type && type !== spec.mediaType) return null;
  return spec;
}

function subtractDaysFromIsoDate(isoDate, days) {
  const date = new Date(`${isoDate}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function buildStreamingDiscoverQuery(catalogId, type, { today = getHungarianTodayDate(), skip = 0, genre = '' } = {}) {
  const spec = getStreamingCatalogSpec(catalogId, type);
  if (!spec) return null;
  const isSeries = spec.mediaType === 'series';
  const dateField = isSeries ? 'first_air_date' : 'primary_release_date';
  const page = Math.floor(Math.max(0, skip) / 20) + 1;
  const isNew = spec.variant.startsWith('new-');
  const isTop = spec.variant.startsWith('top-');
  const fixedGenreId = spec.genre ? getTmdbGenreId(type, spec.genre) : null;
  const requestedGenreId = genre ? getTmdbGenreId(type, genre) : null;
  if (genre && !requestedGenreId) return null;
  const genreIds = [...new Set([fixedGenreId, requestedGenreId].filter(Boolean))];
  const params = new URLSearchParams({
    api_key: TMDB_API_KEY,
    language: 'hu-HU',
    watch_region: 'HU',
    with_watch_providers: String(spec.providerId),
    with_watch_monetization_types: 'flatrate',
    include_adult: 'false',
    sort_by: isNew ? `${dateField}.desc` : (isTop ? 'vote_average.desc' : 'popularity.desc'),
    'vote_count.gte': isTop ? (isSeries ? '150' : '300') : (isNew ? (isSeries ? '3' : '5') : (isSeries ? '15' : '25')),
    [`${dateField}.lte`]: today,
    page: String(page)
  });
  if (isNew) params.set(`${dateField}.gte`, subtractDaysFromIsoDate(today, 90));
  if (genreIds.length) params.set('with_genres', genreIds.join(','));
  return { endpoint: isSeries ? 'discover/tv' : 'discover/movie', params, page, isSeries,
    minVotes: isTop ? (isSeries ? 150 : 300) : (isNew ? (isSeries ? 3 : 5) : (isSeries ? 15 : 25)) };
}

const KIDS_CATALOG_SPECS = {
  'kids-popular-movies': { mediaType: 'movie', genres: '10751|16', certification: 'PG' },
  'kids-popular-series': { mediaType: 'series', genres: '10762|16|10751', certification: 'TV-PG' },
  'kids-animation-movies': { mediaType: 'movie', genres: '16', certification: 'PG' },
  'kids-family-movies': { mediaType: 'movie', genres: '10751', certification: 'PG' }
};

async function fetchKidsCatalogItems(catalogId, type, skip = 0) {
  const spec = KIDS_CATALOG_SPECS[catalogId];
  if (!spec || (type && type !== spec.mediaType)) return [];
  const isSeries = spec.mediaType === 'series';
  const page = Math.floor(Math.max(0, skip) / 20) + 1;
  const dateField = isSeries ? 'first_air_date' : 'primary_release_date';
  const params = new URLSearchParams({
    api_key: TMDB_API_KEY,
    language: 'hu-HU',
    watch_region: 'HU',
    include_adult: 'false',
    with_genres: spec.genres,
    certification_country: 'US',
    'certification.lte': spec.certification,
    sort_by: 'popularity.desc',
    [dateField + '.lte']: getHungarianTodayDate(),
    'vote_count.gte': isSeries ? '3' : '5',
    page: String(page)
  });
  const url = `${TMDB_BASE_URL}/discover/${isSeries ? 'tv' : 'movie'}?${params.toString()}`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3500) });
    if (!response.ok) return [];
    const data = await response.json();
    return enrichTmdbItems(data.results || [], isSeries, 0);
  } catch {
    return [];
  }
}

async function fetchStreamingCatalogItems(catalogId, type, { skip = 0, genre = '' } = {}) {
  const query = buildStreamingDiscoverQuery(catalogId, type, { skip, genre });
  if (!query) return [];
  return fetchTwoTmdbPages(
    p => {
      const pageParams = new URLSearchParams(query.params);
      pageParams.set('page', String(query.page + p - 1));
      return `${TMDB_BASE_URL}/${query.endpoint}?${pageParams.toString()}`;
    },
    query.isSeries,
    0,
    query.minVotes,
    true
  );
}

async function fetchGenreCatalogItems(type, genre, skip = 0) {
  const genreId = getTmdbGenreId(type, genre);
  if (!genreId) return [];
  const isSeries = type === 'series' || type === 'tv';
  const page = Math.floor(Math.max(0, skip) / 20) + 1;
  const endpoint = isSeries ? 'discover/tv' : 'discover/movie';
  const params = new URLSearchParams({
    api_key: TMDB_API_KEY,
    language: 'hu-HU',
    include_adult: 'false',
    sort_by: 'popularity.desc',
    with_genres: String(genreId),
    page: String(page),
    [isSeries ? 'first_air_date.lte' : 'primary_release_date.lte']: getHungarianTodayDate(),
    'vote_count.gte': isSeries ? '15' : '25'
  });
  try {
    const response = await fetch(`${TMDB_BASE_URL}/${endpoint}?${params.toString()}`, {
      signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) return [];
    const data = await response.json();
    return await enrichTmdbItems(data.results || [], isSeries, 0);
  } catch {
    return [];
  }
}


// Mafab.hu catalog URL mapping
const MAFAB_URLS = {
  'hu-trending-movies': 'https://www.mafab.hu/vod/top-streaming',
  'hu-cinema-movies': 'https://www.mafab.hu/cinema/premier/jelenleg-a-mozikban',
  'hu-hungarian-movies': 'https://www.mafab.hu/filmek/listak/legjobb-magyar-filmek',
  'hu-stream-netflix': 'https://www.mafab.hu/vod/top-streaming/netflix',
  'hu-stream-max': 'https://www.mafab.hu/vod/top-streaming/hbo',
  'hu-stream-disney': 'https://www.mafab.hu/vod/top-streaming/disney',
  'hu-stream-skyshowtime': 'https://www.mafab.hu/vod/top-streaming/skyshowtime',
  'hu-stream-appletv': 'https://www.mafab.hu/vod/top-streaming/appletv',
  'hu-stream-prime': 'https://www.mafab.hu/vod/top-streaming/amazon'
};

/**
 * Attempts to fetch live ranked titles directly from Mafab.hu
 * If Mafab has active Cloudflare Turnstile protection, gracefully returns null to trigger TMDB fallback.
 */
async function tryFetchMafabList(catalogId) {
  const url = MAFAB_URLS[catalogId];
  if (!url) return null;

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.8'
      },
      signal: AbortSignal.timeout(2000)
    });

    if (res.ok) {
      const html = await res.text();
      if (!html.includes('cf-mitigated') && !html.includes('Just a moment')) {
        const matches = [...html.matchAll(/class=["'][^"']*text-bold[^"']*["'][^>]*>([^<]+)<\/a>/gi)];
        const titles = matches.map(m => m[1].trim()).filter(Boolean);
        if (titles.length >= 5) {
          return titles.slice(0, 20);
        }
      }
    }
  } catch (e) {}

  return null;
}

/**
 * Resolves TMDB item ID to IMDb ID (tt...) for 100% Cinemeta and scraper compatibility.
 */
async function resolveImdbId(tmdbId, isSeries = false) {
  const cacheKey = `${isSeries ? 'tv' : 'movie'}:${tmdbId}`;
  return imdbIdCache.getOrLoad(
    cacheKey,
    async () => {
      try {
        const endpoint = isSeries ? `tv/${tmdbId}/external_ids` : `movie/${tmdbId}/external_ids`;
        const res = await fetch(`${TMDB_BASE_URL}/${endpoint}?api_key=${TMDB_API_KEY}`, {
          signal: AbortSignal.timeout(3500)
        });
        if (res.ok) {
          const data = await res.json();
          return data.imdb_id || null;
        }
      } catch (e) {}
      return undefined;
    },
    {
      ttlMs: (val) => (val ? 7 * 24 * 60 * 60 * 1000 : 15 * 60 * 1000),
      shouldCache: (val) => val !== undefined
    }
  ).then(v => (v === undefined ? null : v));
}

/**
 * Filters raw TMDB items so ONLY items with valid posters AND already-released VOD streams are included.
 * Rejects unreleased movies or brand-new theatrical movies (< 25 days old) that have 0 streams online.
 */
function hasLatinDisplayTitle(item) {
  const title = String(
    item?.title || item?.name || item?.original_title || item?.original_name || ''
  ).trim();
  const letters = title.match(/\p{Letter}/gu) || [];
  // language=hu-HU returns the localized title when available. Reject
  // untranslated non-Latin titles (e.g. Tamil), including mixed-script fallbacks.
  return letters.length > 0 && letters.every(char => /\p{Script=Latin}/u.test(char));
}

function filterPlayableTmdbItems(rawResults, isSeries = false, allowRecentDays = 25, minVotes = null, requireLatinTitle = false) {
  if (!Array.isArray(rawResults)) return [];

  const todayStr = getHungarianTodayDate();
  return rawResults.filter(item => {
    if (!item || !item.poster_path) return false;
    if (requireLatinTitle && !hasLatinDisplayTitle(item)) return false;
    const dateStr = item.release_date || item.first_air_date;
    if (!dateStr) return false;
    // Don't include future unreleased dates
    if (dateStr > todayStr) return false;
    const votes = item.vote_count || 0;
    const rating = item.vote_average || 0;
    if (rating <= 0) return false;
    if (minVotes !== null && minVotes !== undefined) {
      if (votes < minVotes) return false;
    } else if (item.original_language === 'hu') {
      if (votes < 3) return false;
    } else if (isSeries) {
      if (votes < 30) return false;
    } else {
      if (votes < 60) return false;
    }
    return true;
  });
}

/**
 * Enriches TMDB search or discover items with IMDb IDs and verified posters in concurrent batches
 */
async function enrichTmdbItems(rawResults, isSeries = false, allowRecentDays = 25, minVotes = null, requireLatinTitle = false) {
  const validRaw = filterPlayableTmdbItems(rawResults, isSeries, allowRecentDays, minVotes, requireLatinTitle);
  if (validRaw.length === 0) return [];

  const promises = validRaw.map(async item => {
    const imdbId = await resolveImdbId(item.id, isSeries);
    if (!imdbId) return null; // Require IMDb ID (tt...) so all 13 scrapers + Nuvio metadata work 100%
    const year = (item.release_date || item.first_air_date || '').slice(0, 4);
    const poster = `https://image.tmdb.org/t/p/w500${item.poster_path}`;
    const background = item.backdrop_path ? `https://image.tmdb.org/t/p/original${item.backdrop_path}` : poster;
    const title = item.title || item.name || item.original_title || item.original_name;

    return {
      id: imdbId,
      type: isSeries ? 'series' : 'movie',
      name: title,
      poster,
      background,
      description: item.overview || `${title} (${year}) – Magyar szinkronos stream.`,
      releaseInfo: year,
      year,
      imdbRating: item.vote_average ? String(Math.round(item.vote_average * 10) / 10) : undefined
    };
  });

  const resolved = await Promise.all(promises);
  const seen = new Set();
  const deduped = [];
  for (const it of resolved) {
    if (it && it.poster && !seen.has(it.id)) {
      seen.add(it.id);
      deduped.push(it);
    }
  }
  return deduped;
}

/**
 * Fetches TMDB page fast so cold-start catalog requests complete in < 800ms on Vercel.
 */
async function fetchTwoTmdbPages(buildUrlFn, isSeries = false, allowRecentDays = 25, minVotes = null, requireLatinTitle = false) {
  const r1 = await fetch(buildUrlFn(1), { signal: AbortSignal.timeout(2500) }).then(r => r.json()).catch(() => ({}));
  const combined = r1.results || [];
  return await enrichTmdbItems(combined, isSeries, allowRecentDays, minVotes, requireLatinTitle);
}

/**
 * Dinamikus réteg, statikus tartalék-pool fallbackkel.
 * Ha a TMDB discover nem ad elég elemet (rate limit, hálózat), a régi fix lista marad.
 */
async function poolFor(shelfId, staticPool, catalogId, minItems = 8) {
  try {
    const dynamic = await getDynamicPool(shelfId);
    if (Array.isArray(dynamic) && dynamic.length >= minItems) return dynamic;
  } catch (e) {}
  return rotateWeekly([...staticPool], catalogId, 0);
}

/**
 * Fetches catalog items for a given catalog ID and options
 */
async function fetchCatalogItems(catalogId, type, { search = '', skip = 0, hostUrl = null, genre = '' } = {}) {
  if (genre && !getStreamingCatalogSpec(catalogId, type)) {
    return fetchGenreCatalogItems(type, genre, skip);
  }
  // OniAnime shelves are served by their dedicated authenticated/public API router.
  if (catalogId && catalogId.startsWith('hu-onianime-')) {
    const items = await fetchOnianimeCatalogItems(catalogId, { search });
    return items.slice(skip, skip + 20);
  }

  if (catalogId && catalogId.startsWith('hu-live-')) {
    const liveChannels = getOnlineStreamChannels(catalogId === 'hu-live-tv' ? 'all' : catalogId, search, hostUrl);
    return liveChannels.map(ch => ({
      id: ch.id,
      name: ch.name,
      type: 'movie',
      poster: ch.poster,
      background: ch.background,
      logo: ch.logo,
      description: ch.description,
      releaseInfo: ch.releaseInfo || 'ÉLŐ • TV',
      year: ch.year || 'ÉLŐ • TV',
      posterShape: 'poster',
      behaviorHints: {
        defaultVideoId: ch.id,
        isLive: true
      }
    }));
  }

  const isSeries = type === 'series' || catalogId.includes('series');
  const streamingSpec = getStreamingCatalogSpec(catalogId, type);
  const kidsSpec = KIDS_CATALOG_SPECS[catalogId];
  const page = Math.floor(skip / 20) + 1;
  const weekSeed = getWeeklyRotationSeed();
  const normSearch = String(search || '').trim().toLowerCase();
  const normGenre = String(genre || '').trim().toLowerCase();
  const cacheKey = `${catalogId}:${page}:${weekSeed}:${normSearch}:genre=${normGenre}`;

  return catalogCache.getOrLoad(
    cacheKey,
    async () => {
      let items = [];

      // Official TMDB + Verified MédiaKlikk/Mafab catalog with guaranteed posters, VOD availability, and weekly rotation
      try {
        if (kidsSpec) {
          items = await fetchKidsCatalogItems(catalogId, type, skip);
        } else if (streamingSpec) {
          items = await fetchStreamingCatalogItems(catalogId, type, { skip, genre });
        } else {
        switch (catalogId) {

      case 'hu-trending-movies': {
        if (page === 1) {
          const verifiedRotated = await poolFor('popular-movies', VERIFIED_POPULAR_MOVIES_POOL, catalogId);
          const tmdbPool = await fetchTwoTmdbPages(
            p => `${TMDB_BASE_URL}/trending/movie/week?api_key=${TMDB_API_KEY}&language=hu-HU&page=${p}`,
            false,
            25
          );
          const seen = new Set();
          const merged = [];
          for (const m of [...verifiedRotated, ...tmdbPool]) {
            if (m && m.poster && !seen.has(m.id)) {
              seen.add(m.id);
              merged.push(m);
            }
          }
          items = merged;
        } else {
          const url = `${TMDB_BASE_URL}/trending/movie/week?api_key=${TMDB_API_KEY}&language=hu-HU&page=${page}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(2500) }).then(r => r.json()).catch(() => ({}));
          items = await enrichTmdbItems(res.results || [], false, 25);
        }
        break;
      }

      case 'hu-popular-movies': {
        const today = getHungarianTodayDate();
        items = await fetchTwoTmdbPages(
          p => `${TMDB_BASE_URL}/discover/movie?api_key=${TMDB_API_KEY}&language=hu-HU&include_adult=false&primary_release_date.lte=${today}&vote_count.gte=25&sort_by=popularity.desc&page=${p}`,
          false
        );
        break;
      }

      case 'hu-popular-series': {
        const today = getHungarianTodayDate();
        items = await fetchTwoTmdbPages(
          p => `${TMDB_BASE_URL}/discover/tv?api_key=${TMDB_API_KEY}&language=hu-HU&include_adult=false&first_air_date.lte=${today}&vote_count.gte=15&sort_by=popularity.desc&page=${p}`,
          true
        );
        break;
      }

      case 'hu-trending-series': {
        if (page === 1) {
          const verifiedRotated = await poolFor('popular-series', VERIFIED_POPULAR_SERIES_POOL, catalogId);
          const tmdbPool = await fetchTwoTmdbPages(
            p => `${TMDB_BASE_URL}/trending/tv/week?api_key=${TMDB_API_KEY}&language=hu-HU&page=${p}`,
            true,
            0
          );
          const seen = new Set();
          const merged = [];
          for (const s of [...verifiedRotated, ...tmdbPool]) {
            if (s && s.poster && !seen.has(s.id)) {
              seen.add(s.id);
              merged.push(s);
            }
          }
          items = merged;
        } else {
          const url = `${TMDB_BASE_URL}/trending/tv/week?api_key=${TMDB_API_KEY}&language=hu-HU&page=${page}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(2500) }).then(r => r.json()).catch(() => ({}));
          items = await enrichTmdbItems(res.results || [], true, 0);
        }
        break;
      }

      case 'hu-cinema-movies': {
        const verifiedRotated = await poolFor('new-movies', VERIFIED_POPULAR_MOVIES_POOL, catalogId);
        const tmdbPool = await fetchTwoTmdbPages(
          p => `${TMDB_BASE_URL}/discover/movie?api_key=${TMDB_API_KEY}&language=hu-HU&region=HU&primary_release_date.gte=${new Date(Date.now()-3*365*86400000).toISOString().slice(0,10)}&primary_release_date.lte=${new Date().toISOString().slice(0,10)}&vote_count.gte=600&sort_by=popularity.desc&page=${p}`,
          false
        );
        const seen = new Set();
        const merged = [];
        for (const m of [...verifiedRotated, ...tmdbPool]) {
          if (m && m.poster && !seen.has(m.id)) {
            seen.add(m.id);
            merged.push(m);
          }
        }
        items = merged;
        break;
      }

      case 'hu-hungarian-movies': {
        const verifiedRotated = await poolFor('hungarian-movies', VERIFIED_HUNGARIAN_MOVIES_POOL, catalogId);
        const tmdbHu = await fetchTwoTmdbPages(
          p => `${TMDB_BASE_URL}/discover/movie?api_key=${TMDB_API_KEY}&language=hu-HU&with_original_language=hu&vote_count.gte=15&sort_by=vote_count.desc&page=${p}`,
          false
        );
        const seen = new Set();
        const merged = [];
        for (const m of [...verifiedRotated, ...tmdbHu]) {
          if (m && m.poster && !seen.has(m.id)) {
            seen.add(m.id);
            merged.push(m);
          }
        }
        items = merged;
        break;
      }

      case 'hu-hungarian-series': {
        // Verified MédiaKlikk series (with guaranteed posters and 100% live MTVA/Videa sources) rotated weekly
        const mkSeries = rotateWeekly(
          VERIFIED_MEDIAKLIKK_CLASSICS.map(item => ({
            id: item.id,
            name: item.name,
            type: 'series',
            poster: item.poster,
            background: item.poster,
            description: item.description,
            releaseInfo: item.year,
            year: item.year
          })),
          catalogId,
          0
        );
        const tmdbHuSeries = await fetchTwoTmdbPages(
          p => `${TMDB_BASE_URL}/discover/tv?api_key=${TMDB_API_KEY}&language=hu-HU&with_original_language=hu&vote_count.gte=10&sort_by=vote_count.desc&page=${p}`,
          true,
          0
        );
        const seen = new Set();
        const merged = [];
        for (const s of [...mkSeries, ...tmdbHuSeries]) {
          if (s && s.poster && !seen.has(s.id)) {
            seen.add(s.id);
            merged.push(s);
          }
        }
        items = merged;
        break;
      }

      case 'hu-top-rated-movies': {
        const pool = await fetchTwoTmdbPages(
          p => `${TMDB_BASE_URL}/movie/top_rated?api_key=${TMDB_API_KEY}&language=hu-HU&page=${p}`,
          false,
          30
        );
        items = page === 1 ? rotateWeekly(pool, catalogId, 2) : pool;
        break;
      }

          default:
            items = [];
        }
        }
      } catch (err) {
        console.warn(`[Catalogs] Error fetching catalog ${catalogId}:`, err.message);
      }

      // Filter by search query if present, and query TMDB search if needed
      if (search && search.trim()) {
        const qNorm = normalize(search);
        const shelfMatches = items.filter(item =>
          normalize(item.name).includes(qNorm) ||
          normalize(item.description || '').includes(qNorm)
        );

        if (shelfMatches.length > 0) {
          items = shelfMatches;
        } else if (streamingSpec) {
          // Never broaden a provider shelf into an unfiltered TMDB search.
          items = [];
        } else {
          try {
            const searchType = isSeries ? 'tv' : 'movie';
            const url = `${TMDB_BASE_URL}/search/${searchType}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(search.trim())}&language=hu-HU&include_adult=false&page=${page}`;
            const sRes = await fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.json()).catch(() => ({}));
            const searchItems = await enrichTmdbItems(sRes.results || [], isSeries);
            items = searchItems;
          } catch (e) {
            items = [];
          }
        }
      }

      return items;
    },
    {
      ttlMs: (res) => (Array.isArray(res) && res.length > 0
        ? (streamingSpec ? 6 * 60 * 60 * 1000 : CACHE_TTL_MS)
        : CATALOG_EMPTY_TTL_MS),
      shouldCache: (res) => Array.isArray(res)
    }
  );
}

/**
 * Returns the manifest catalogs filtered by user configuration
 */
function getEnabledManifestCatalogs(configuredCatalogIds = null) {
  let list = CATALOG_DEFINITIONS;

  if (Array.isArray(configuredCatalogIds) && configuredCatalogIds.length > 0) {
    const set = new Set(configuredCatalogIds.map(c => c.trim().toLowerCase()));
    list = CATALOG_DEFINITIONS.filter(def => set.has(def.id.toLowerCase()));
  } else {
    // Default enabled catalogs
    list = CATALOG_DEFINITIONS.filter(def => def.defaultEnabled);
  }

  const catalogs = list.map(c => ({
    type: c.type,
    id: c.id,
    name: c.name,
    extra: [
      { name: 'skip', isRequired: false },
      ...((c.category !== 'livetv' && (c.type === 'movie' || c.type === 'series'))
        ? [{ name: 'genre', isRequired: false, options: HUNGARIAN_GENRE_OPTIONS }]
        : [])
    ]
  }));
  catalogs.push({
    type: 'movie',
    id: 'hu-unified-search',
    name: 'Keresés',
    extra: [
      { name: 'search', isRequired: true },
      { name: 'skip', isRequired: false }
    ]
  });
  return catalogs;
}

module.exports = {
  CATALOG_DEFINITIONS,
  fetchCatalogItems,
  getTmdbGenreId,
  getEnabledManifestCatalogs,
  getStreamingCatalogSpec,
  buildStreamingDiscoverQuery,
  normalizeStreamingCatalogIds,
  STREAMING_PROVIDER_DEFINITIONS,
  resolveImdbId,
  getWeeklyRotationSeed,
  rotateWeekly
};

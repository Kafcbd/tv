# Deterministic Addon (prototype 0.3.0)

Standalone Nuvio/Stremio-compatible HTTP addon prototype. It is isolated under `deterministic-addon/` and does not change FilmTár HU or DiabloTorrent source files.

## Dedicated Vercel project

Create a separate Vercel project connected to `Kafcbd/tv` with **Root Directory** set to `deterministic-addon`. Do not change the existing FilmTár `tv` project root. The build command is `npm run build` (runs the full test suite). The manifest endpoint is `/manifest.json`.

## Local run

```sh
cd deterministic-addon
npm test
npm start
```

The service listens on `PORT` (default 7000).

## Endpoints

- `/manifest.json` — addon manifest
- `/health` — version and enabled/planned source counts
- `/sources` — all 25 source classifications
- `/stream/movie/tt1234567.json` — movie streams
- `/stream/series/tt1234567:1:1.json` — episode streams

## Source status

Eleven sources currently have adapters registered as enabled: Moviedrive, JobbMintATV, Filmy HU, Sorozat.cc, Sorozatok.net, Animedrive, Filmsarok, FilmKing.eu (movies), FilmPapa HD (movies), Filmecske (movies), and Onlinefilmekingyen. JobbMintATV, Sorozat.cc and Sorozatok.net are newly wired into the standalone runtime.

The seven former overlap entries have now been addressed in this addon: JobbMintATV, Sorozat.cc and Sorozatok.net have enabled adapters; DMDAMedia and Filmvilág2 have conservative adapters but remain conditional; Filmezek and Indavideó have explicit no-result adapters because the supplied Kodi build does not provide the metadata needed for strict matching.

Thirteen entries remain `conditional` because the checked Kodi source does not reliably supply the year/type/episode metadata required by the strict selector, or has login/CAPTCHA/session constraints: wofvideo, Mozikatalógus, PPCRN, DMDAMedia, Filmvilág2, Filmezek, Indavideó, MoziMix, NetMozi, 3728 HU, MoziGo, stb.hu, and IndaFilm.

Scream is excluded because the Kodi source requires an account and Widevine DRM.

## Matching policy

No fuzzy scoring. A source candidate is accepted only when exactly one result matches a requested title alias, release year, and media type. Series episodes additionally require exact season and episode. Missing metadata is not inferred; it causes rejection/conditional status.

## Verification limits

Adapter tests use deterministic fixtures. Passing fixtures do not prove that the live source website is currently available or that every provider URL is directly playable in Nuvio. Live HTTP and device playback checks remain separate acceptance steps.

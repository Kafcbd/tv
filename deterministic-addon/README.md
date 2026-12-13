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

Eight sources currently have adapters enabled: Moviedrive, Filmy HU, Animedrive, Filmsarok, FilmKing.eu (movies), FilmPapa HD (movies), Filmecske (movies), and Onlinefilmekingyen.

Seven entries are marked `overlap` because they already exist in FilmTár HU: JobbMintATV, Filmezek, Sorozat.cc, DMDAMedia, Sorozatok.net, Filmvilág2, and Indavideó.

Nine entries remain `conditional` because the checked Kodi source does not reliably supply the year/type/episode metadata required by the strict selector, or has login/CAPTCHA/session constraints: wofvideo, Mozikatalógus, PPCRN, MoziMix, NetMozi, 3728 HU, MoziGo, stb.hu, and IndaFilm.

Scream is excluded because the Kodi source requires an account and Widevine DRM.

## Matching policy

No fuzzy scoring. A source candidate is accepted only when exactly one result matches a requested title alias, release year, and media type. Series episodes additionally require exact season and episode. Missing metadata is not inferred; it causes rejection/conditional status.

## Verification limits

Adapter tests use deterministic fixtures. Passing fixtures do not prove that the live source website is currently available or that every provider URL is directly playable in Nuvio. Live HTTP and device playback checks remain separate acceptance steps.

# Deterministic Addon

Standalone Nuvio/Stremio-compatible addon prototype. The project lives under this directory and does not change the FilmTár implementation.

## Current implementation

- Strict deterministic title, year and media-type selection.
- Series selection is split into show-detail selection followed by exact season/episode selection.
- Source links are returned only after one unique accepted detail/episode candidate.
- Moviedrive is the first enabled adapter, based on the bundled Kodi addon source:
  - JSON search endpoint with explicit Film/Sorozat type.
  - Movie watch endpoint.
  - Series detail endpoint and season/episode map.
  - Direct HTTP(S) source extraction.
- Cinemeta metadata lookup resolves the IMDb ID into title aliases and release year.

## Run

```bash
npm test
npm start
```

Endpoints:

- `/manifest.json`
- `/stream/movie/tt0000000.json`
- `/stream/series/tt0000000:1:1.json`
- `/sources`
- `/health`

## Status

Moviedrive adapter and mocked adapter tests are implemented. The tests have not yet been executed in GitHub Actions, and live Moviedrive/Nuvio playback has not been verified. Other source adapters remain planned or conditional in `src/sources.js`.

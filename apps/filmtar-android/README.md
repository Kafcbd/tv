# FilmTár Android

Vite + React + Capacitor Android alapalkalmazás. A kezdőképernyő 30 másodpercenként ellenőrzi a backend /api/health végpontját.

- Alapértelmezett backend: https://tv-kafcbd.vercel.app
- Másik backend buildkor: VITE_FILMTAR_API_URL=https://...
- Web build: npm install && npm run build
- Debug APK: npm run android:debug (Node 24, Java 21 és Android SDK 37 szükséges)

A GitHub Actions FilmTár Android debug APK workflow minden app- vagy core-változás után debug APK-t készít és filmtar-android-debug-apk néven 14 napig letölthető artifactként tárolja. Telefonról a GitHub repository Actions lapján nyisd meg a legutóbbi sikeres futást, majd az Artifacts részből töltsd le és csomagold ki az APK-t.

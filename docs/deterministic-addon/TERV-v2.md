# Új Nuvio addon — teljes terv, 25 forrás

## Alapelvek

- Teljesen új kiegészítő, a FilmTár kódjához nem nyúlunk.
- Nuvióban automatikus működés, böngészés nélkül.
- Pontozás nincs. Determinisztikus igen/nem döntés.
- Egy forrás csak akkor ad streamet, ha pontosan egy adatlap felel meg egyszerre: pontos cím, azonos év, azonos típus, sorozatnál azonos évad és epizód.
- Eltérés vagy több megfelelő adatlap esetén az adott forrás nem ad találatot.
- Az adatlap forrásait nem ellenőrizzük külön; a helyes adatlap kiválasztása a feladat.
- Videómegosztónál plusz ellenőrzés: videócím, év/epizódjelölés, játékidő.
- IMDb-értékelés nem IMDb-azonosító, elfogadásra nem használható.
- Felhasználói jelszót nem kezelünk.
- Meglévő GitHub branchek csak olvashatók; munka csak új branchen.

## Közös modell

Minden forrásmodul három műveletet ad:

1. `search(request)` — jelöltadatlapok.
2. `episodes(candidate, season)` — epizódjelöltek elfogadott sorozatadatlapról.
3. `sources(candidate, episode?)` — forráslinkek csak elfogadott adatlapról vagy epizódoldalról.

Jelöltmezők: forrás, adatlap-azonosító, címek, év, típus, évad/epizód, nyelv, minőség, eredeti cím.
Forráslink mezők: proveniencia, szolgáltató, nyelv, felirat, minőség, feloldási igény.

Címnormalizálás: ékezet, írásjel, nyelvjelölés egységesítése. Folytatás sorszáma, alcím és részszöveges egyezés nem fogadható el.

## Források besorolása

### Első kör — 10 forrás

| Forrás | Indok |
|---|---|
| Moviedrive | Strukturált JSON, típus, év, epizódazonosító |
| JobbMintATV | Magyar/angol cím, év, külön film/sorozat, SxxExx epizód |
| Filmezek | Magyar cím, év, külön sorozatág, videóazonosító |
| Filmy HU | Év, explicit sorozatjelölés, rendezett epizódok |
| Sorozat.cc | Strukturált típus/év, sorozat-, epizód- és embed-azonosító |
| wofvideo | Egyszerű sorozatfelismerés, évad/epizód lista |
| Filmsarok | Explicit film/sorozat típusjelölés, dátum |
| Mozikatalogus | Strukturált adat, típus, nyelv, rendezett epizódok |
| Animedrive | Külön film/sorozat ág, epizódlinkek |
| PPCRN | Külön sorozat-, évad- és epizódfolyamat |

### Második kör — 7 forrás

| Forrás | Indok |
|---|---|
| Filmking.eu | Év és típus kezelhető, epizódstruktúra összetettebb |
| dmdamedia | Év, típus, évadkezelés; opcionális fiók kihagyva |
| FilmPapa HD | Cím, év, belső azonosító; opcionális fiók kihagyva |
| Sorozatok.net | Részszöveges keresés miatt szigorú elfogadás kell |
| Onlinefilmekingyen | Év és URL-alapú típus, epizódazonosítás korlátozottabb |
| Filmvilag2 | Típusfelismerés gyenge, zárolt tartalom külön akadály |
| Filmecske | Típusbizonyosság gyenge, régi szerkezet |

### Feltételes — 7 forrás

| Forrás | Feltétel |
|---|---|
| MoziMix | A vizsgált verzióban a keresés belépéshez kötött; jelszókezelés nélkül csak akkor, ha nyilvános út van |
| NetMozi | Captcha és session-kezelés külön döntési pont |
| 3728 HU | Cloudflare/CAPTCHA-kezelés és összetettség külön döntési pont |
| MoziGo | Session-kezelés, találatok filmként kezelve |
| stb.hu | Típusadat hiányos, belső videóazonosító önmagában kevés |
| IndaFilm | Nincs külön keresés, kategóriaböngészésre épül |
| Indavideó | Videómegosztó, külön cím- és játékidő-ellenőrzés, alacsonyabb prioritás |

### Kihagyandó — 1 forrás

| Forrás | Indok |
|---|---|
| Scream | Kötelező fiók és Widevine DRM |

Összesen: 10 + 7 + 7 + 1 = 25 forrás.

## Ütemezés

1. Közös váz: kérésmodell, jelöltmodell, kiválasztó, forráslink-modell, cache, időkorlát, naplózás, teszthalmaz.
2. Első kör 10 forrása, mindegyik a közös teszthalmazon ellenőrizve.
3. Második kör 7 forrása, gyenge metaadat esetén szigorúbb egyezéssel.
4. Feltételes források egyenkénti döntéssel; amelyik jelszó, captcha-megkerülés vagy DRM nélkül nem működik, kimarad.
5. Scream kihagyva.

## Tesztelés

Kötelező 20 tesztes közös teszthalmaz: címnormalizálás, címváltozatok, remake, film/sorozat keveredés, hiányzó év/típus, pontos és szomszédos epizód, rossz évad, két azonos adatlap, nincs találat.

Modul akkor kész, ha átmegy a teszthalmazon, és minden stream visszakövethető egyetlen elfogadott adatlapra vagy epizódoldalra.

## Kész-definíció

Az addon akkor kész, ha Nuvióban tesztelhető, az első kör forrásai működnek, és a többi forrás besorolása és állapota egyértelmű. Terv vagy üres váz önmagában nem kész állapot.

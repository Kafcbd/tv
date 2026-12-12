# Új Nuvio addon — teljes terv

## 1. Cél és alapelvek

- Nuvióban használható, automatikus működés; nem böngészős addon.
- Nem a FilmTár pontozásos működése: nincs relevancia-pontozás, nincs stream-szintű egyeztetés.
- Determinisztikus adatlap-kiválasztás: pontos cím, azonos év, azonos típus, sorozatnál azonos évad/epizód.
- Pontosan egy elfogadott adatlap esetén ad egy forrás streamet; nulla vagy több esetén üres eredmény.
- Az adatlap-alapú oldalak forrásait nem ellenőrizzük külön; a helyes adatlap kiválasztása a feladat.
- Videómegosztónál plusz ellenőrzés: videócím, év/epizódjelölés, játékidő.
- Felhasználói jelszót nem kezelünk; opcionális fiókos részek kimaradnak.
- Meglévő GitHub branchek csak olvashatók; munka csak új branchen történhet.

## 2. Architektúra

### Közös réteg

- Kérésmodell: típus, magyar/eredeti/alternatív címek, év, évad, epizód, külső azonosítók.
- Jelöltmodell: forrás, adatlap-azonosító, címek, év, típus, évad/epizód, nyelv, minőség, eredeti cím.
- Kiválasztó: igen/nem szabályok, pontozás nélkül; elutasítási ok naplózása.
- Forráslink-modell: proveniencia, szolgáltató, nyelv, felirat, minőség, feloldási igény.
- Hoster-feloldó réteg elkülönítve a forrásmoduloktól.
- Cache, forrásonkénti időkorlát, hibakezelés, naplózás.
- Konfiguráció: források ki/bekapcsolása, nyelv- és minőségpreferencia, videómegosztó külön kapcsolóval.

### Forrásmodul-felület

Minden modul három műveletet ad:

1. `search(request)` — jelöltadatlapok.
2. `episodes(candidate, season)` — epizódjelöltek elfogadott sorozatadatlapról.
3. `sources(candidate, episode?)` — forráslinkek csak elfogadott adatlapról vagy epizódoldalról.

A modul nem pontoz, nem ad streamet keresési találatból közvetlenül.

## 3. Címváltozatok

- Normalizálás: ékezet, kis/nagybetű, írásjel, kötőjel/kettőspont egységesítése.
- Ismert nyelv- és minőségjelölés eltávolítható a cím végéről.
- Évszám a cím végén csak egyező évvel távolítható el.
- Folytatás sorszáma, alcím, „Chapter/Part/Rész” nem tüntethető el.
- Ismeretlen címváltozat elutasítandó; a változatot kell felvenni, nem a szabályt lazítani.
- Részleges címegyezés nem elég.

## 4. Források és ütemezés

### 1. fázis

| Forrás | Fókusz |
|---|---|
| Moviedrive | Év, leírás, évad/epizód tisztán továbbvive |
| JobbMintATV | Film/sorozat kategóriák, év, IMDb-mező |
| Filmezek | Médiatípus, videóazonosító, szolgáltatók |
| wofvideo | Tömör sorozat/epizód szerkezet |
| Filmy HU | Év, típus, IMDb-mező |
| Sorozat.cc | Részletes adatlap- és epizódazonosítók |

### 2. fázis

MoziMix, Filmsarok, Filmking.eu, Mozikatalogus, Animedrive, PPCRN, dmdamedia, FilmPapa HD.
Ahol év-adat nincs, szigorúbb cím- és típusegyezés; bizonytalanság esetén üres eredmény. Opcionális fiókos részek kihagyva.

### 3. fázis

Sorozatok.net, Onlinefilmekingyen, Filmvilag2, Filmecske, NetMozi, 3728 HU, MoziGo, stb.hu, IndaFilm.
NetMozi és 3728 HU külön döntési pont captcha/session/összetettség miatt. Gyenge metaadatú forrás csak egyértelmű címegyezésnél ad találatot.

### 4. fázis — külön kezelés

- Indavideó: videómegosztó-modell, cím- és játékidő-ellenőrzés, alacsonyabb prioritás.
- Scream: fiók és Widevine/DRM miatt külön modul vagy kihagyás, külön döntés után.

## 5. Minden modulra érvényes szabályok

- Keresés magyar és eredeti címmel.
- Jelölt csak évvel és típussal fogadható el.
- Külső azonosító eltérése kizáró ok, ha az adatlap ad ilyet.
- Sorozatnál előbb adatlap, utána pontos epizód; szomszédos epizód nem helyettesít.
- Forráslink csak elfogadott adatlapról vagy epizódoldalról, provenienciával.
- Hiba, időtúllépés vagy bizonytalanság esetén üres eredmény ebből a forrásból.
- Nincs felhasználói jelszó tárolása vagy továbbítása.

## 6. Tesztelés

Kötelező közös teszthalmaz, 20 eset:

- címnormalizálás: ékezet, írásjel, nyelvjelölés, év a cím végén;
- címváltozatok: folytatás, alcím, ismert/ismeretlen alternatív cím, részleges cím;
- adatlap-azonosság: remake, film/sorozat keveredés, hiányzó év/típus;
- epizód: pontos, szomszédos, rossz évad;
- bizonytalanság: két azonos adatlap, nincs találat.

Új szabály csak új tesztesettel együtt vehető fel. Modul akkor kész, ha átmegy a teszthalmazon, és minden stream visszakövethető egyetlen elfogadott adatlapra vagy epizódoldalra.

## 7. Kockázatok

- Oldalstruktúra változása: modulonkénti tesztek, gyors kikapcsolhatóság.
- Captcha/session: külön döntési pont, nem automatikus bekerülés.
- Opcionális fiók: kihagyva.
- Gyenge metaadat: szigorúbb egyezés, bizonytalanság esetén üres eredmény.
- Videómegosztó téves találat: cím- és játékidő-ellenőrzés, alacsonyabb prioritás.
- DRM: külön modul vagy kihagyás.

## 8. GitHub-munkarend

- Meglévő branchek: csak olvasás, módosítás nincs.
- Munka csak új branchen.
- Új branchre csak új fájlok kerülnek ebben a tervezési szakaszban; meglévő fájl nem módosul.

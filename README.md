# Tilbudsjagt

En lille hjemmeside, der hver uge viser de bedste supermarkedstilbud tæt på dig.
Den vurderer, om hvert tilbud reelt er billigt.

> **Kæder:** Netto, Føtex, Bilka, Rema 1000, Lidl, Coop 365, Kvickly, SuperBrugsen, Dagli'Brugsen,
> Meny, Spar, Løvbjerg, Min Købmand og ABC Lavpris (ny i 2026). Slå kæder til/fra i `scraper/chains.py`.
> Løvbjerg har i øjeblikket ingen avis på eTilbudsavis, så den viser 0 tilbud.

---

## Sådan virker det

1. **Hent** (Python, tre gange om ugen på GitHub)
   - Tilbud og butikker fra eTilbudsavis.dk (Tjek).
   - Normalpriser fra Rema 1000's webshop.
2. **Vurder** (Python)
   - Pris pr. kg, liter eller stk.
   - Sammenligner med før-pris, normalpris og prishistorik.
3. **Vis** (hjemmesiden i mappen `docs/`)
   - **Nær et sted:** skriv adresse eller postnummer, eller brug GPS. Skyderen bestemmer afstanden (300 m – 50 km).
   - **På vejen:** skriv fra (fx arbejde) og til (fx hjem) og vælg cykel, bil eller gå.
     Siden finder ruten og viser tilbud i butikker tæt på ruten. Skyderen bestemmer, hvor stor en omvej du gider.
   - **Dagligvarer først:** kød & fisk, frugt & grønt og tørvarer står øverst, derefter mejeri, brød, pålæg og frost.
     Drikkevarer, slik, husholdning og pleje vises, når du vælger dem. Non-food vises aldrig.
   - Hvert tilbud vises som et kort med billede, mærke ("Godt tilbud" osv.), pris, normalpris og hvad du sparer.
     Tryk på kortet for detaljer. Tryk **+** for at lægge det på indkøbslisten.
   - Siden sammenligner med andre kæder i nærheden (eller på ruten).

### Menuen (☰ øverst til højre)
- **🍲 Ugeplan & budget:** sæt dit budget pr. måned (fx 3.000 kr, mål 2.000 kr), antal personer og store portioner.
  Vælg for hver dag i næste uge, om du spiser frokost/aftensmad hjemme, og tilføj gæster.
  Aftensmad laves til 2 dage ad gangen (meal prep, kan ændres), frokost er rugbrød med pålæg (leverpostej, tunsalat, æggesalat, hønsesalat, pålæg og ost).
  Ét samlet indkøb om søndagen: ens varer lægges sammen, og prisen måles mod dit budget. Brugt beløb fra dine kvitteringer vises også.
- **Opskrifter:** 31 retter (dahl, chili, lasagne, frikadeller …) med pris ud fra tilbud nær dig eller på din rute.
  Det, der ikke er på tilbud, regnes med Rema 1000's normalpris. Siden laver en plan for 5 aftener med variation
  og kan lægge alle ingredienser på indkøbslisten. 👍/👎 og dine kvitteringer påvirker, hvilke retter der foreslås.
  Retterne står i `scraper/opskrifter.json` – tilføj gerne dine egne.
- **📷 Mine kvitteringer:** tag et billede af kvitteringen. Teksten læses **på telefonen** (Tesseract.js).
  Du kan rette varerne, før de gemmes. Kvitteringstekst fra en app kan også indsættes.
- **⭐ Mine varer & tips:** regelbaseret læring ud fra dine kvitteringer: hvor tit du køber en vare,
  hvad du plejer at betale, og om den er billigere nu. Fx "Godt tidspunkt: Kyllingebryst er på tilbud til 25 kr.
  Du plejer at betale 44,95 kr, og det er 7 dage siden, du købte den sidst." På forsiden får dine faste varer mærket "⭐ Du køber tit".
- **📈 Pristrends:** laveste tilbudspris og normalpris uge for uge for basisvarer (fra prishistorikken) og dine egne priser fra kvitteringer.
  Efter nogle måneder kan man se, hvornår på året varer er billigst.
- **🔒 Mine data:** backup til fil, hent backup og slet alle data.

**Et lukket system pr. person:** Kvitteringer, tips, madplan-valg og indkøbsliste gemmes kun i den enkeltes browser.
Der er ingen konto og ingen server. Dine venner kan ikke se dine data, og du kan ikke se deres. Ingen AI – kun regler og statistik.

**Privatliv:** Postnumre slås op på telefonen. En adresse eller rute slås op hos OpenStreetMap
(Nominatim/Photon til adresser, FOSSGIS til ruter) – gratis og uden konto. Intet gemmes hos os.
Valg og indkøbsliste gemmes kun i den enkeltes browser.
Billederne hentes direkte fra eTilbudsavis' billedserver, når siden vises. Vi gemmer ingen billeder.

Der bruges ingen betalte API'er og ingen AI i den løbende drift.
Python-koden bruger kun standardbiblioteket. Du skal ikke installere pakker.

## Mærkerne

| Mærke | Betyder |
|---|---|
| **Godt tilbud** | Reel besparelse på mindst 20 % |
| **OK** | Reel besparelse på 5–20 % |
| **Ikke et rigtigt tilbud** | Under 5 % besparelse, pustet før-pris, eller billigere hos en anden kæde i nærheden |
| **Ukendt** | Ikke nok data endnu |

"Reel besparelse" regnes ud fra (i denne rækkefølge):
1. Kædens egen før-pris i avisen – hvis den holder (se reglerne nedenfor).
2. Kædens egen laveste pris de seneste 30 dage, fra vores prishistorik.
3. Normalprisen hos Rema 1000 for en tilsvarende vare (kun ved sikkert match, mindst 85 %, og samme pakningsstørrelse).
4. Gennemsnittet i prishistorikken (kræver mindst 3 tidligere målinger).

### Regler fra loven, som siden tjekker
Der findes ikke ét offentligt katalog over "rigtige" priser. Hver kæde sætter selv sine priser.
Men loven sætter grænser, og dem bruger vi:

- **Før-prisen** skal være kædens laveste pris de seneste **30 dage** (14 dage for varer, der hurtigt bliver dårlige)
  ([prismærkningsbekendtgørelsen § 9 a](https://taenk.dk/raadgivning/markedsfoering/nye-regler-tilbudspriser)).
  Har vi set varen billigere i kæden i den periode, kalder siden før-prisen pustet og bruger den laveste pris i stedet.
- **Et tilbud bør højst vare 10 dage** (5 for letfordærvelige varer).
  Gælder en pris længere, får den mærket "Fast pris", og før-prisen bruges ikke.
  Siden bruger kun 10-dages-grænsen, fordi ugeaviser også kører 7 dage med kød.
- **Konkurrenternes priser** er kædernes eget pejlemærke. Siden sammenligner derfor med normalprisen hos Rema 1000
  og med samme vare hos andre kæder i nærheden samme uge.

30-dages-tjekket virker først, når prishistorikken har et par uger.

Tryk "Sådan er det vurderet" på et tilbud for at se tallene.

**Bemærk:** I de første uger er mange tilbud "Ukendt".
Prishistorikken vokser hver uge, så vurderingen bliver bedre over tid.
Siden sammenligner også med samme vare hos andre kæder inden for din afstand.
Er varen mindst 5 % billigere dér, bliver tilbuddet til "Ikke et rigtigt tilbud".
Non-food (legetøj, tøj, elektronik, pynt) vises ikke.

---

## Kør det på din egen computer (Windows)

Du skal have Python installeret (du har Python 3.14).

1. Åbn PowerShell i mappen `tilbudsjagt`.
2. Hent nye tilbud og opdatér data (tager ca. 4 minutter):

```powershell
python scraper/run_weekly.py
```

3. Start en lille lokal webserver:

```powershell
python -m http.server 8765 --directory docs
```

4. Åbn http://localhost:8765 i din browser.

Vil du kun køre vurderingen igen uden at hente nyt (fx efter du har ændret en regel):

```powershell
python scraper/run_weekly.py --reuse
```

---

## Installér som app på telefonen
Siden er en "web-app" (PWA): den kan lægges på hjemmeskærmen og åbner i fuld skærm med eget ikon – uden App Store.
- **iPhone (Safari):** tryk Del-knappen → **Føj til hjemmeskærm**.
- **Android (Chrome):** tryk ⋮ → **Installér app** / **Føj til startskærm**.
Det virker først, når siden ligger på https (GitHub Pages). Appen virker også uden net med de sidst hentede tilbud.

## Læg siden online med GitHub (gratis)

GitHub gemmer koden, kører opdateringen automatisk og viser siden.
Din computer behøver ikke være tændt. Det tager ca. 20 minutter første gang.

### 1. Opret en GitHub-konto
1. Gå til [github.com/signup](https://github.com/signup).
2. Følg trinene. Vælg den gratis plan.
3. Dit **brugernavn** bliver en del af linket til siden. Vælg et, du gerne vil dele.

### 2. Installér GitHub Desktop
1. Hent programmet på [desktop.github.com](https://desktop.github.com/) og installér det.
2. Åbn det, og log ind med din GitHub-konto.

### 3. Læg mappen op på GitHub
1. I GitHub Desktop: **File → Add local repository**.
2. Vælg mappen `tilbudsjagt`.
3. Programmet siger, at mappen ikke er et repository. Tryk **create a repository**.
4. Navn: `tilbudsjagt`. Tryk **Create repository**.
5. Tryk **Publish repository** øverst.
6. **Fjern fluebenet** ved "Keep this code private". Gratis GitHub Pages kræver et offentligt repository.
   (Koden og tilbudsdata kan ses af alle, der finder repoet. Din placering og indkøbsliste er ikke med.)
7. Tryk **Publish repository**.

### 4. Slå siden til (GitHub Pages)
1. Gå til dit repository på github.com: `https://github.com/DIT-BRUGERNAVN/tilbudsjagt`.
2. Tryk **Settings** → **Pages** (i menuen til venstre).
3. Under **Source** vælg **GitHub Actions**.

### 5. Kør den første opdatering
1. Tryk fanen **Actions**. Tryk den grønne knap, hvis GitHub beder dig slå Actions til.
2. Vælg **Opdater tilbud** til venstre.
3. Tryk **Run workflow** → **Run workflow**.
4. Vent 5–10 minutter. Et grønt flueben betyder, at det virkede.

### 6. Din side og dit link
Siden ligger nu på:

```
https://DIT-BRUGERNAVN.github.io/tilbudsjagt/
```

**Del linket** med dine venner på Messenger, SMS eller lignende. Det er det hele.
Siden er "noindex", så den dukker ikke op på Google. Kun dem, der har linket, finder den.
Tip: På mobilen kan man vælge "Føj til hjemmeskærm" i browseren, så siden ligner en app.

### Automatisk opdatering
- Siden opdaterer sig selv **mandag, onsdag og lørdag** tidligt om morgenen.
  Kæderne udgiver aviser på forskellige dage, så én gang om ugen ville misse nogle.
- Hver kørsel gemmer prishistorikken i mappen `data/history/`, så siden bliver klogere over tid.
- **Kør en opdatering manuelt:** Actions → Opdater tilbud → Run workflow.

### Når du ændrer noget i koden
1. Gem ændringen i mappen på din computer.
2. I GitHub Desktop: tryk **Fetch origin**/**Pull origin** først (henter de seneste data fra GitHub).
3. Skriv en kort besked nederst til venstre, og tryk **Commit to main**.
4. Tryk **Push origin**. Ændrer du noget i `docs/`, bliver siden udgivet igen af sig selv.

---

## Kilder

| Hvad | Kilde | Bemærkning |
|---|---|---|
| Tilbud, aviser, butikker | [eTilbudsavis.dk](https://etilbudsavis.dk/) via Tjek's API (`squid-api.tjek.com`) | Uofficielt og udokumenteret API. Ingen offentlige brugervilkår. robots.txt tillader alt. |
| Normalpriser | [Rema 1000 webshop](https://shop.rema1000.dk/) (`api.digital.rema1000.dk`) | robots.txt tillader alt. Vi gemmer kun navn og pris, ingen billeder. |
| Postnumre → placering | Beregnet af butikkernes placering | DAWA (Dataforsyningen) er lukket. Opslaget sker på telefonen. |
| Adresser | [Nominatim](https://nominatim.org/) og [Photon](https://photon.komoot.io/) (OpenStreetMap) | Gratis, ingen nøgle. Højst 1 opslag pr. sekund. Kun når brugeren trykker "Find". |
| Ruter | [FOSSGIS OSRM](https://routing.openstreetmap.de/) | Gratis, ingen nøgle. Hvis den ikke svarer, bruges en lige linje. |
| Produktbilleder | eTilbudsavis' billedserver | Vises direkte derfra (ikke kopieret). |
| Kvitteringslæsning | [Tesseract.js](https://github.com/naptha/tesseract.js) (gratis, open source) | Programmet og den danske sprogpakke hentes første gang (ca. 5 MB). Billedet læses på telefonen. |

**Hensyn vi tager:**
- Ét kald pr. sekund og kun tre korte kørsler om ugen.
- Hvert tilbud linker til avisen på eTilbudsavis.
- Ingen produktbilleder kopieres. De vises direkte fra eTilbudsavis med link til avisen.
- Siden er "noindex", så den ikke dukker op på Google.
- Kun til privat, ikke-kommerciel brug blandt venner.

---

## Hvad typisk går i stykker – og hvordan du fikser det

| Problem | Årsag | Løsning |
|---|---|---|
| "Ingen tilbud hentet" | Tjek har ændret API'et eller blokerer | Prøv igen senere. Virker det ikke, skal `scraper/fetch_tjek.py` rettes. |
| "Rema-priser kunne ikke hentes" | Rema har ændret webshoppen | Siden bruger sidste uges priser. Ret `scraper/fetch_rema_prices.py`. |
| Siden er tom i browseren | Siden er åbnet som fil (dobbeltklik) | Brug den lokale webserver (se ovenfor). |
| Forkert kategori | Nøgleordet mangler | Tilføj ordet i `scraper/categories.py`, og kør med `--reuse`. |
| Mærkeligt match | To varer ligner hinanden for meget | Justér grænserne øverst i `scraper/evaluate.py`. |
| Mit postnummer findes ikke | Ingen supermarkeder i postnummeret | Siden bruger det nærmeste postnummer. Brug "Brug min placering" for præcision. |
| Rødt kryds under Actions | En kilde fejlede, eller GitHub blev blokeret | Tryk på kørslen og læs den røde linje. Kør igen senere. Den gamle side bliver liggende imens. |
| Siden opdaterer ikke mere | GitHub slår planlagte kørsler fra efter 60 dage uden aktivitet | Actions → Opdater tilbud → **Enable workflow**. (Normalt holder de ugentlige data-commits den i gang.) |
| Siden viser 404 | Pages er ikke slået til | Settings → Pages → Source: **GitHub Actions**, og kør opdateringen igen. |
| "Push rejected" i GitHub Desktop | GitHub har nyere data end din computer | Tryk **Pull origin** først, derefter **Push origin**. |
| "Ingen tilbud hentet" kun på GitHub | Tjek blokerer GitHubs servere | Kør `python scraper/run_weekly.py` på din computer, og push data via GitHub Desktop. |

## Mapper

```
scraper/          Python: hent og vurder
  run_weekly.py   kør denne
  chains.py       kæderne (slå kæder til/fra her)
  fetch_tjek.py   tilbud, aviser, butikker
  fetch_rema_prices.py  normalpriser
  matching.py     matcher varer på tværs af kilder
  evaluate.py     vurdering og mærker
  categories.py   kategorier
  meals.py        madplan (priser) og pristrends
  opskrifter.json opskriftsbogen
data/history/     prishistorik, én fil pr. uge
.github/workflows/opdater.yml  den automatiske opdatering
docs/             hjemmesiden (det GitHub Pages viser)
  app.js          forsiden, tilbud, liste, sted og rute
  meals.js        madplan
  personal.js     kvitteringer, tips, pristrends, mine data
  data/           data til siden (laves af run_weekly.py)
```

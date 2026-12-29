# Fra mælk til familiens mad

En lille, statisk hjemmeside til forældre: Hvor er barnet i overgangen fra mælk til familiens mad, og hvad kan I prøve nu?

Du skriver barnets fødselsdato, og siden viser så:

- **Konsistens-linealen:** hvilke slags mad passer til barnets alder, fra 4 måneder til 3 år.
- **Hvad kan dit barn nu?:** færdigheder, du kan sætte kryds ved.
- **Forslag:** hvad barnet er klar til at prøve nu, hvad næste skridt er, og hvad hvert skridt venter på.
- **Undgå eller begræns:** hvad der er godt at vente med eller spare på i barnets alder.
- **Hver dag:** mælk, måltider, fedtstof, D-vitamin og drikke.
- **Fase for fase:** de enkelte perioder, med et forslag til en dag.
- **Uenigheder:** hvor kilderne siger noget forskelligt.
- **Søgning:** søg i alle sidens punkter og find de sider i Mad til små og Mad til børn, der handler om det.

Hvert punkt har en kildeknap, fx `MtS 13`. Knappen åbner kildens PDF på den rigtige side.

> **Uofficielt.** Siden er ikke lavet eller godkendt af Sundhedsstyrelsen, Fødevarestyrelsen, Komiteen for Sundhedsoplysning, Mejeriforeningen eller Landbrug & Fødevarer. Den er et kort sammendrag med egne ord og erstatter hverken kilderne eller jeres sundhedsplejerske eller læge. Spørgsmål om barnets helbred skal I tage med sundhedsplejersken eller lægen.

## Kilder

Sidetallene passer til netop disse udgaver:

| Kort | Titel | Udgiver | Udgave | Sidetal |
|---|---|---|---|---|
| MtS | [Mad til små – fra mælk til familiens mad](https://www.sst.dk/media/vahjdbr4/mad-til-smaa-fra-maelk-til-familiens-mad.pdf) | Sundhedsstyrelsen, Fødevarestyrelsen og Komiteen for Sundhedsoplysning | 5. udgave, 1. oplag, 2020 | Trykt side = PDF-side |
| MtB | [Mad til børn – fra skemad til madpakker](https://www.ernaeringsfokus.dk/media/dspptjlg/mad-til-boern_2024_web.pdf) | Mejeriforeningen og Landbrug & Fødevarer | 9. reviderede udgave, 1. oplag, marts 2024 | Hver PDF-side er et opslag (to trykte sider). Trykt s. 10–11 = PDF-side 6. |
| SB | [Sunde børn – til forældre med børn i alderen 0-2 år](https://www.sst.dk/media/st3pmfct/sundeboern_tilgaengelig.pdf) | Sundhedsstyrelsen og Komiteen for Sundhedsoplysning | 23. udgave, 2021 | PDF-side = trykt side + 1 |
| HB | [Ernæring til spædbørn og småbørn – en håndbog for sundhedspersonale](https://www.sst.dk/media/ke2lqjkj/ernaering-til-spaedboern-en-haandbog-for-sundhedspersonale.pdf) | Sundhedsstyrelsen | 4. udgave, 1. oplag, 2019 | PDF-side = trykt side + 1 |

Nogle punkter bygger på nuværende officielle råd, der ikke står i hæfterne. De er tydeligt mærket **"Ikke fra hæfterne"** og linker til deres kilde på sundhed.dk. Lige nu gælder det D-vitamin og modermælkserstatning/æg (tjekket 7. december 2026).

## Privatliv

Siden har ingen server-del, ingen cookies, ingen statistik og ingen sporing. Skrifttyperne ligger på siden selv.

Fødselsdatoen og dine kryds gemmes kun i din egen browser (`localStorage`), og knappen **Ryd** sletter dem.

**Smart søgning** kører af sig selv, hvor browseren kan klare det; ellers bruges den almindelige søgning. Der er ingen indstilling. Den bruger sprogmodellen EmbeddingGemma 300M via [transformers.js](https://github.com/huggingface/transformers.js). Modellen hentes først, når man går til søgefeltet eller søger, fra Hugging Face og jsDelivr: ca. 220 MB første gang, derefter fra browserens cache. Den hentes ikke, hvis browseren er sat til at spare på data. Ingen søgning sendes ud af browseren. Ellers henter siden intet udefra.

## Sådan virker søgningen

Punkterne er korte, så ét punkt for sig siger for lidt om, hvad det handler om. Derfor laves der søgevektorer af flere slags:

- **Udsagn:** hver enkelt del af et langt punkt, fx ét måltid i en dagsplan.
- **Punkt:** hele punktet.
- **Emneafsnit:** alle punkter om samme emne, samlet i ét afsnit (`data/topics.json`).
- **Forældrespørgsmål:** det, forældre spørger om, når punktet er svaret (`data/questions.json`). De giver den største forbedring, fordi spørgsmål ligner andre spørgsmål mere, end de ligner svaret.
- **Uden for guiden:** spørgsmål, som guiden ikke svarer på, fx om søvn og bleer (`data/offtopic.json`), så siden kan sige det ærligt.

Udsagn og punkter får emnets titel med som overskrift. Et punkt rangeres efter sit bedste udsagn eller hele punktet, efter det forældrespørgsmål, der ligner mest, og justeret lidt efter emnet og efter ord, der passer direkte. Ord med andre endelser, sammensatte ord og små slåfejl tæller også. Kun punkter tæt på det bedste vises.

Modellen kører i baggrunden, på grafikchippen hvis der er en, ellers på processoren. Browseren tester først modellen mod en kendt vektor, så en fejl i grafikdriveren ikke giver tilfældige resultater.

**Stavefejl** rettes, før der søges (`lasange` → `lasagne`, `pop corn` → `popcorn`), og siden viser, hvad den søgte efter. Et ukendt ord bliver kun til et af guidens egne ord, når det ligner nok. `data/words.json` er rigtige ord, som ellers ville blive rettet forkert (`skole` → `skåle`). Byg den igen, hvis der kommer mange nye ord i `data/`:

```bash
npm pack dictionary-da dictionary-en
```

Pak dem ud, lav en ordliste af hver med `npx hunspell-reader words -o da.txt index.dic`, og kør:

```bash
npm run words -- da.txt en.txt
```

**Hæfternes sider** (`data/pages.json`) søges på samme måde, men for sig, og vises først, over guidens egne svar: en beskrivelse med egne ord, højst ét kort citat pr. trykt side og et link til siden. Hæfternes egen tekst ligger hverken i repoet eller på siden. Sunde børn og Håndbogen er ikke med.

Mål effekten af en ændring med:

```bash
npm run eval-search
```

```bash
npm run eval-pages
```

```bash
npm run eval-misspelled
```

## Ret en fejl

Alt indhold ligger i `data/*.json`. Hvert punkt har mindst én kilde som `{"book": "mts", "page": 13}`. For MtB skrives opslaget, fx `"page": "10–11"`. Eksterne kilder skrives som `{"label": "sundhed.dk ↗", "url": "https://…"}`.

1. Ret teksten eller sidetallet i den relevante fil:

   | Fil | Indhold |
   |---|---|
   | `skills.json` | Færdigheder |
   | `rules.json` | Trin med `min`, `max` og `needs` |
   | `avoid.json` | Undgå eller begræns, med `to` |
   | `daily.json` | Hver dag |
   | `phases.json` | Fase for fase |
   | `disagreements.json` | Uenigheder |
   | `bands.json` | Linealen |
   | `synonyms.json` | Engelske søgeord |
   | `topics.json` | Emner til søgningen; hvert punkt skal stå under mindst ét |
   | `questions.json` | Spørgsmål, som punktet svarer på; hvert punkt skal have mindst ét |
   | `pages.json` | Hæfternes sider: beskrivelse, spørgsmål og evt. et citat på højst 15 ord |
   | `offtopic.json` | Spørgsmål, som guiden ikke svarer på |

2. Skriv med egne ord, og skriv "barnet" eller "dit barn", aldrig "hun" eller "han". Et direkte citat må højst være på 15 ord, og der må højst være ét citat pr. side i kilden. Skriv ingen medicindoser.
3. Tjek dataene:

   ```bash
   npm run check-data
   ```

4. Byg søgevektorerne igen, hvis du har ændret tekst. Det kræver, at modellen hentes én gang:

   ```bash
   npm run embeddings
   ```

5. Kør testen:

   ```bash
   npm test
   ```

Du kan også oprette en issue med punktet, kilden og den rigtige side.

## Kør lokalt

```bash
npm ci
```

```bash
npm run serve
```

Åbn http://localhost:8080/. Til testen skal Chromium være installeret:

```bash
npx playwright install chromium
```

Siden udgives på GitHub Pages med `.github/workflows/pages.yml` ved hvert push til `main`, efter at testene er bestået.

## Licens

- **Kildekoden** er under MIT-licens.
- **Sammendragene** i `data/` er skrevet med egne ord og må genbruges under samme licens, så længe der henvises til kilderne.
- **Hæfterne** tilhører deres udgivere. De ligger ikke i dette repo; siden linker kun til dem.
- **Ordlisten** `data/words.json` er et udtræk af [Stavekontrolden](http://www.stavekontrolden.dk) (© Foreningen for frit tilgængelige sprogværktøjer) og er under Mozilla Public License 1.1, samt af SCOWL's engelske ordliste (© Kevin Atkinson).
- **Skrifttyperne** Fraunces og Figtree er under SIL Open Font License (`assets/fonts/`).
- **Sprogmodellen** EmbeddingGemma 300M til smart søgning er under [Gemma Terms of Use](https://ai.google.dev/gemma/terms) og hentes direkte fra Hugging Face.

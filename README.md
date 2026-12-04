# league-data-hub

Adună meciurile și clasamentele din mai multe surse (deocamdată
[alltimesport.ro](https://www.alltimesport.ro)) într-o bază Postgres pe
[Neon](https://neon.tech) și le servește printr-un API JSON public, doar citire.
Site-urile echipei citesc din API și nu au acces direct la bază.

```
 alltimesport.ro ─┐   sync (GitHub Actions,           ┌─► basecamp-team-website
 (alte surse) ────┼─► de 2 ori pe zi) ──► Neon ──► API ┼─► alte site-uri
 (API-uri) ───────┘   rol proprietar       (hub)  (Vercel, └─► orice client
                                                  rol read-only)
```

Proiectul are două părți, în același repo:

| Parte | Unde rulează | Conexiune la bază |
|---|---|---|
| **sync** (`src/cli.ts`): scraping și scriere | GitHub Actions, cron | `DATABASE_URL`: rolul proprietar |
| **API** (`api/v1/*.ts`): citire | Vercel Functions | `DATABASE_URL_READONLY`: rolul `hub_api`, doar SELECT pe schema `api` |

## Cum funcționează

1. **Competițiile** de urmărit sunt rânduri în `hub.competitions`: sursa
   (`ats`), configurația ei (`leagueId`, `standingsDivizia`) și codul sub care o
   vede site-ul Base Camp (`site_code`). Ca să adaugi o divizie sau un sezon nou,
   adaugi un rând. Codul nu se schimbă.
2. **Adaptorul** sursei (`src/sources/<sursă>/`) citește paginile și întoarce
   o formă comună: meciuri, clasament și atenționări.
3. **Sync-ul** (`src/sync.ts`) leagă echipele din sursă de `hub.teams` prin
   `hub.team_aliases`. O echipă nouă e creată automat, cu
   `needs_review = true`. Apoi scrie meciurile (upsert după id-ul din sursă)
   și înlocuiește clasamentul, totul într-o singură tranzacție. Fiecare rulare
   e notată în `hub.sync_runs`.
4. **API-ul** citește doar view-urile din schema `api`. Rolul lui nu are acces
   la tabelele din `hub` și nu poate scrie nimic.

### Ce se păstrează între rulări

- `report` (cronica meciului) se scrie de mână. Sync-ul nu o suprascrie.
- `updated_at` pe un meci se schimbă doar când se schimbă ceva vizibil (scor,
  dată, loc etc.). „Ultima actualizare” de pe site înseamnă deci o schimbare
  reală.
- Dacă sursa corectează un scor, următorul sync îl corectează și în bază.
- Dacă un adaptor nu găsește niciun meci, rularea eșuează fără să scrie nimic.
  De obicei înseamnă că s-a schimbat structura paginii.

## API

Toate rutele sunt `GET`, întorc JSON și au CORS deschis. Răspunsurile sunt
cache-uite pe CDN-ul Vercel 30 de minute, iar după aceea se servesc vechi cât
timp se reîmprospătează în fundal. Datele se schimbă doar de două ori pe zi, iar
baza Neon (care adoarme după 5 minute fără activitate) e trezită rar.

| Rută | Conținut |
|---|---|
| `/api/v1/feed` | `{ matches, standings, updatedAt }` pentru site-ul Base Camp (competițiile cu `site_code`) |
| `/api/v1/matches` | Meciurile competițiilor active. Filtre: `competition_id`, `team_id`, `from`, `to` (ISO), `played=true\|false`, `limit` (max 1000) |
| `/api/v1/standings` | Clasamentele competițiilor active, sau `?competition_id=` |
| `/api/v1/teams` | `id`, `name`, `short`, `crest_url` |
| `/api/v1/competitions` | Competițiile și starea ultimului sync (util ca health check) |

Exemple:

```
/api/v1/matches?team_id=1&played=false              următoarele meciuri ale echipei 1
/api/v1/matches?team_id=1&played=true&limit=5       ultimele 5 rezultate
/api/v1/standings?competition_id=ats-a-2026-2027
```

Un parametru invalid întoarce `400` cu `{ "error": "..." }`.

## Configurare, o singură dată

Connection string-urile nu stau în fișiere din repo. Cel de scriere stă în
**GitHub Secrets** (îl folosește doar cron-ul), iar cel de citire în **Vercel**
(îl folosește doar API-ul). Migrările și sync-ul rulează în GitHub Actions, deci
pentru configurare nu ai nevoie de nimic instalat local.

Ordinea contează: baza → GitHub (care creează tabelele) → rolul read-only →
Vercel → site.

### Pasul 1. Proiectul Neon

1. Intră pe [console.neon.tech](https://console.neon.tech) și fă-ți cont (merge
   și cu GitHub).
2. **New Project**:
   - **Project name**: `league-data-hub`
   - **Postgres version**: 17
   - **Cloud provider**: AWS, **Region**: *AWS Europe Central 1 (Frankfurt)*,
     aceeași regiune în care rulează API-ul pe Vercel (`fra1`).
   - **Create**.
3. Pe pagina proiectului apasă **Connect** (dreapta sus). În fereastră:
   - **Branch**: `production`, **Database**: `neondb`, **Role**: `neondb_owner`
   - **Connection pooling**: **oprit**
   - bifează **Show password**, apoi copiază connection string-ul.

   Rezultatul arată așa (fără `-pooler` în host):
   ```
   postgresql://neondb_owner:npg_xxxx@ep-cool-name-12345678.eu-central-1.aws.neon.tech/neondb?sslmode=require
   ```
   Ține-l în clipboard pentru pasul 2. Nu-l salva într-un fișier.

Documentație: [Connect from any app](https://neon.com/docs/connect/connect-from-any-app),
[Connection pooling](https://neon.com/docs/connect/connection-pooling).

### Pasul 2. Repo-ul GitHub și secretul

1. Repo-ul: [github.com/Florin14/league-data-hub](https://github.com/Florin14/league-data-hub)
   (privat). Pe un repo privat cron-ul nu se oprește niciodată singur, iar o
   rulare consumă ~1 minut din cele
   [2.000 gratuite pe lună](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions).
2. Secretul: **Settings → Secrets and variables → Actions → New repository
   secret**
   ([link direct](https://github.com/Florin14/league-data-hub/settings/secrets/actions/new)):
   - **Name**: `DATABASE_URL`
   - **Secret**: connection string-ul de la pasul 1
   - **Add secret**

   GitHub nu-l mai arată după salvare și îl ascunde (`***`) în loguri.
3. Prima rulare: **Actions → sync → Run workflow**
   ([link direct](https://github.com/Florin14/league-data-hub/actions/workflows/sync.yml)),
   branch `main`, câmpurile goale, **Run workflow**.
   - Jobul `test` rulează typecheck-ul și testele.
   - Jobul `sync`, pasul `npm run db:migrate`, creează schemele `hub` și `api`,
     rolul `hub_reader` și competiția ATS (`applied 001_core.sql` …
     `003_seed_ats.sql`).
   - Pasul `sync` citește alltimesport.ro și scrie: `meciuri: 77 …`,
     `clasament: 14 echipe`.

   De acum cron-ul rulează singur, la 23:30 și 07:00 ora României (vara cu o
   oră mai târziu; GitHub poate întârzia câteva minute). Dacă o rulare eșuează,
   primești email de la GitHub.

Documentație: [Secrete în GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions),
[Rulare manuală](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/manually-running-a-workflow).

### Pasul 3. Rolul read-only pentru API

API-ul nu folosește `neondb_owner`, ci un rol care poate doar citi view-urile
din schema `api`. Îl creezi după prima rulare de la pasul 2, pentru că are
nevoie de `hub_reader`.

1. Generează o parolă. În PowerShell, pe calculatorul tău:
   ```powershell
   $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | % { $_.ToString('x2') }) -join ''
   ```
   Iese un șir de 48 de caractere hex, fără caractere care trebuie codate în URL.
2. În Neon: **SQL Editor** (meniul din stânga), branch `production`, baza
   `neondb`. Rulează, cu parola ta în loc de `PAROLA`:
   ```sql
   create role hub_api login password 'PAROLA' in role hub_reader;
   alter role hub_api set default_transaction_read_only = on;
   ```
3. Verifică, tot în SQL Editor:
   ```sql
   select count(*) from api.feed_matches;   -- 77
   ```
4. Connection string-ul lui: **Connect**, cu **Role** `neondb_owner` și
   **Connection pooling** **pornit** (apare `-pooler` în host). Copiază-l și
   înlocuiește `neondb_owner:npg_xxxx` cu `hub_api:PAROLA`:
   ```
   postgresql://hub_api:PAROLA@ep-cool-name-12345678-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require
   ```
   Neon nu știe parola rolurilor create din SQL, de aceea o pui tu.

### Pasul 4. API-ul pe Vercel

1. [vercel.com/new](https://vercel.com/new) → **Import Git Repository**. Dacă
   `league-data-hub` nu apare în listă: **Adjust GitHub App Permissions** și dă
   acces la repo.
2. **Configure Project**:
   - **Project Name**: `league-data-hub`
   - **Framework Preset**: *Other*. Restul (build, output, regiunea `fra1`)
     vine din `vercel.json`. Nu schimba nimic.
   - **Environment Variables**: **Key** `DATABASE_URL_READONLY`, **Value**
     connection string-ul de la pasul 3.4. **Nu** pune `DATABASE_URL` aici.
   - **Deploy**.
3. Verifică (adresa exactă e pe pagina proiectului, la **Domains**):
   - `https://league-data-hub.vercel.app/api/v1/competitions`: `last_status`
     trebuie să fie `"success"`.
   - `https://league-data-hub.vercel.app/api/v1/feed`: 77 de meciuri, 14 rânduri
     de clasament.

Documentație: [Environment variables pe Vercel](https://vercel.com/docs/environment-variables).

### Pasul 5. Site-ul Base Camp

1. În proiectul Vercel al site-ului: **Settings → Environment Variables**:
   - **Key**: `VITE_DATA_API_URL`
   - **Value**: adresa API-ului, fără `/` la final (ex.
     `https://league-data-hub.vercel.app`)
   - **Environments**: Production și Preview → **Save**
2. **Deployments** → ultimul deploy → **⋯ → Redeploy**. Vite pune variabila în
   cod la build, deci fără redeploy site-ul nu o vede.
3. Local, dacă vrei date live și în `npm run dev`: un fișier `.env.local` în
   site, cu aceeași linie. Adresa API-ului e publică, nu e un secret.

### Opțional: rulare pe calculatorul tău

Doar dacă vrei să testezi local sync-ul sau API-ul: copiază `.env.example` în
`.env` (e în `.gitignore`, nu ajunge în repo) și completează-l. Fără `.env`,
`npm run sync:dry` merge oricum, fără bază.

## Comenzi

```bash
npm run sync:dry                  # citește sursele și afișează, fără bază
npm run sync:dry -- --out s.json  # plus tot ce a citit, într-un fișier
npm run sync                      # citește și scrie în bază
npm run sync -- --competition ats-a-2026-2027
npm run db:migrate                # aplică migrările noi din db/migrations
npm run api:dev                   # API-ul local pe :8787, cu DATABASE_URL_READONLY din .env
npm test                          # parserul ATS, pe paginile salvate în test/fixtures
npm run typecheck
```

`sync:dry` fără `DATABASE_URL` folosește competițiile din `src/defaults.ts`.

## Adăugări frecvente

**Divizia B1 sau B2 de la ATS:** pe `www.alltimesport.ro`, B1 are
`league_id=30` / `divizia=2`, iar B2 `league_id=31` / `divizia=3`.

```sql
insert into hub.competitions (id, site_code, name, season, source, source_config)
values ('ats-b1-2026-2027', null, 'ATS Divizia B1', '2026/2027', 'ats',
        '{"baseUrl":"https://www.alltimesport.ro","leagueId":30,"standingsDivizia":2}');
```

`site_code = null` înseamnă că divizia apare în `/api/v1/matches`, dar nu și în
feed-ul site-ului Base Camp.

**Sezon nou:** dezactivează sezonul vechi (`active = false`) și adaugă unul
nou. Sezoanele trecute ATS sunt pe subdomenii (`ats2025-2026.alltimesport.ro`),
cu alte `league_id`. Id-urile echipelor pot diferi între sezoane, deci uită-te
în `hub.teams` după echipe cu `needs_review = true`.

**Echipă nouă apărută în sursă:** sync-ul o creează cu un nume aproximativ
(„BLACK WOLVES” devine „Black Wolves”) și o semnalează în atenționări. Corectează
`name`, `short` și `crest_url` în `hub.teams`. Pentru site-ul Base Camp, numele
trebuie să fie identic cu cel din `src/data/teams.ts`, altfel nu apare sigla.

**O sursă nouă (alt site sau un API):** un folder nou în `src/sources/`, cu un
`SourceAdapter` care întoarce un `SourceSnapshot` (vezi `src/types.ts`). Îl
înregistrezi în `src/sources/index.ts`, apoi adaugi competiția în
`hub.competitions` cu `source` egal cu id-ul adaptorului. Pentru scraping,
salvează o pagină în `test/fixtures/` și scrie teste pe ea, ca la ATS.

**O rută nouă în API:** un view nou în schema `api` (migrare nouă în
`db/migrations`, care se încheie cu `grant select ... to hub_reader`), o funcție
în `src/api/handlers.ts` și un fișier de 5 rânduri în `api/v1/`.

## Politețe față de surse

Cel mult două rulări pe zi și două cereri pe competiție, cu o pauză de 1,5 s
între cereri. `robots.txt` de pe alltimesport.ro permite accesul. Dacă
organizatorii oferă un export sau un API, e de preferat: un adaptor nou îl
poate folosi fără alte schimbări.

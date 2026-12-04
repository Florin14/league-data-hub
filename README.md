# league-data-hub

Aduce automat meciurile și clasamentele din surse externe (deocamdată
[alltimesport.ro](https://www.alltimesport.ro)) în baza aplicației
**football_tracking** (Neon, branch `development`) și le servește printr-un API
JSON public, doar citire, pentru site-urile echipei.

Înlocuiește importul din Excel (`POST /import-matches`): meciurile apar direct
în aplicație, cu scor, oră și locație, iar golurile, prezențele și restul se
leagă de ele ca până acum.

```
 alltimesport.ro ─┐   sync (GitHub Actions,        baza football_tracking (Neon)
 (alte surse) ────┼─► de 2 ori pe zi) ──scrie──►  public.*  ◄── aplicația (FastAPI)
 (API-uri) ───────┘                               hub.*, api.*
                                                      │ citește (rol read-only)
                                                      ▼
                                          API pe Vercel ──► basecamp-team-website
                                                        └─► alte site-uri
```

| Parte | Unde rulează | Conexiune la bază |
|---|---|---|
| **sync** (`src/cli.ts`): scraping și scriere | GitHub Actions, cron | `DATABASE_URL`: același rol ca aplicația |
| **API** (`api/v1/*.ts`): citire | Vercel Functions | `DATABASE_URL_READONLY`: rolul `hub_api`, doar SELECT pe schema `api` |

## Ce scrie în baza aplicației

Pentru fiecare competiție urmărită (un rând în `hub.competitions`), într-o
singură tranzacție:

1. **Liga.** Caută în `public.leagues` liga `league_name` din turneul
   `tournament_name` (fără să conteze majusculele) și o creează doar dacă nu
   există. Id-ul găsit rămâne în `hub.competitions.league_id`.
2. **Echipele.** Fiecare echipă din sursă e legată de una din `public.teams`
   și legătura rămâne în `hub.team_links`:
   - echipa noastră (ATS id 96) → echipa marcată `isDefault` în aplicație;
   - celelalte după nume, fără diacritice, prefixe (ACS, FC, AS...), oraș și
     ani: „ACS STRANIERII 2009” = „Stranierii CJ”, „ACS LION CUBS” = „Lion Cubs
     Cluj-Napoca”;
   - dacă nu există, o creează, cu numele din `hub.team_hints`;
   - dacă numele se potrivește cu **două** echipe din aplicație, se oprește
     fără să scrie nimic și îți spune cum s-o legi de mână.

   Echipele intră și în `league_teams`.
3. **Meciurile.** Un meci din sursă e legat de unul din `public.matches`
   (legătura e în `hub.match_links`):
   - dacă a fost legat înainte, îl actualizează;
   - altfel caută în ligă un meci încă nelegat, cu aceeași gazdă, același
     oaspete și aceeași etapă (sau etapă necompletată). Așa sunt preluate
     meciurile importate deja din Excel, fără duplicate;
   - altfel îl creează.
4. **Clasamentul aplicației** (`public.ranking`) e recalculat cu aceeași
   formulă ca `ranking_service.py`.
5. **Clasamentul oficial** al sursei (cu departajările și penalizările ATS) e
   păstrat separat, în `hub.standings`. Pe el îl afișează site-ul.

### Ce nu atinge niciodată

- `youtube_url`, golurile, cartonașele, prezențele, jucătorii;
- meciurile din ligă adăugate de mână și nelegate de sursă (ex. un amical);
- scorul și starea unui meci pentru care sursa nu are încă scor. Un meci
  urmărit live în aplicație (`ONGOING`) rămâne așa.

### Convențiile aplicației, respectate

- `timestamp` e ora României, fără fus orar.
- Neprezentarea are data **2000-01-01 00:00** (`isForfeitDate` din frontend),
  fără locație, `FINISHED`, cu scorul de la masa verde.
- Un meci amânat fără dată nouă (ATS pune 01.01.1970) nu e creat până primește
  dată. Dacă exista deja, își păstrează data, iar API-ul îl arată ca amânat.

> **Atenție, în aplicație:** importul din Excel salvează neprezentările cu data
> 1970-01-01, iar frontend-ul le recunoaște doar după 2000-01-01. API-ul hub-ului
> le tratează pe amândouă ca neprezentări, dar în aplicație cele importate din
> Excel nu apar ca neprezentări.

### Dependența de structura aplicației

Hub-ul citește și scrie coloanele aplicației (`matches.team1_id`, `_location`,
`ranking."leagueId"` etc.). View-urile din `api` și cheile străine din `hub`
depind de ele. Dacă o migrare Alembic redenumește sau șterge una dintre aceste
coloane, migrarea eșuează cu „cannot drop/alter ... because other objects depend
on it”. Atunci se actualizează întâi hub-ul.

## API

Toate rutele sunt `GET`, întorc JSON și au CORS deschis. Se publică doar
ligile urmărite de hub, cu toate meciurile lor (și cele adăugate de mână în
aplicație). Răspunsurile sunt cache-uite pe CDN-ul Vercel 30 de minute, iar
după aceea se servesc vechi cât timp se reîmprospătează în fundal. Așa baza e
trezită rar.

| Rută | Conținut |
|---|---|
| `/api/v1/feed` | `{ matches, standings, updatedAt }` pentru site-ul Base Camp (competițiile cu `site_code`) |
| `/api/v1/matches` | Meciurile competițiilor active. Filtre: `competition_id`, `team_id` (id-ul din aplicație), `from`, `to` (ISO), `played=true\|false`, `limit` (max 1000) |
| `/api/v1/standings` | Clasamentele oficiale ale competițiilor active, sau `?competition_id=` |
| `/api/v1/teams` | Echipele din ligile urmărite: `id`, `name`, `short`, `crest_url` |
| `/api/v1/players` | Lotul echipei noastre (isDefault): număr, post, profil (hub.player_profiles), prezențe, goluri, pase decisive, cartonașe din aplicație |
| `/api/v1/club` | Echipa noastră: id, nume, siglă |
| `/api/v1/logo?team_id=` | Sigla din aplicație (teams.logo), ca imagine |
| `/api/v1/avatar?player_id=` | Avatarul din aplicație, ca imagine |
| `/api/v1/competitions` | Competițiile, liga din aplicație și starea ultimului sync (`last_status: "ok"`) |

```
/api/v1/matches?team_id=1&played=false              următoarele meciuri ale echipei 1
/api/v1/matches?team_id=1&played=true&limit=5       ultimele 5 rezultate
/api/v1/standings?competition_id=ats-a-2026-2027
```

Un parametru invalid întoarce `400` cu `{ "error": "..." }`. API-ul nu vede
jucători, utilizatori sau alte date ale aplicației: rolul lui are acces doar la
view-urile din schema `api`.

## Configurare, o singură dată

Connection string-urile nu stau în fișiere din repo. Cel de scriere stă în
**GitHub Secrets** (îl folosește doar cron-ul), iar cel de citire în **Vercel**
(îl folosește doar API-ul). Migrările și sync-ul rulează în GitHub Actions, deci
nu ai nevoie de nimic instalat local.

Ordinea: connection string → GitHub (dry-run, apoi sync) → rolul read-only →
Vercel → site.

### Pasul 1. Connection string-ul bazei football_tracking

1. [console.neon.tech](https://console.neon.tech) → proiectul aplicației
   football_tracking.
2. **Connect** (dreapta sus). În fereastră:
   - **Branch**: `development`, cel folosit de aplicație;
   - **Database**: baza aplicației;
   - **Role**: același rol ca în `DATABASE_URL` al backend-ului (de obicei
     `neondb_owner`). Hub-ul are nevoie de drepturi de scriere pe tabelele
     aplicației și de dreptul de a crea schemele `hub` și `api`;
   - **Connection pooling**: **oprit** (fără `-pooler` în host);
   - **Show password**, apoi copiază connection string-ul.
   ```
   postgresql://neondb_owner:npg_xxxx@ep-cool-name-12345678.eu-central-1.aws.neon.tech/<baza>?sslmode=require
   ```
   Ține-l în clipboard pentru pasul 2. Nu-l salva într-un fișier.

Notează și regiunea proiectului (în **Settings**). Dacă nu e Frankfurt
(`aws-eu-central-1`), schimbă `regions` în `vercel.json` cu
[regiunea Vercel](https://vercel.com/docs/edge-network/regions) cea mai apropiată.

Documentație: [Connect from any app](https://neon.com/docs/connect/connect-from-any-app),
[Branches](https://neon.com/docs/introduction/branching).

### Pasul 2. Secretul GitHub, dry-run și primul sync

1. Repo-ul: [github.com/Florin14/league-data-hub](https://github.com/Florin14/league-data-hub)
   (privat). O rulare consumă ~1 minut din cele
   [2.000 gratuite pe lună](https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions).
2. Secretul: **Settings → Secrets and variables → Actions → New repository
   secret**
   ([link direct](https://github.com/Florin14/league-data-hub/settings/secrets/actions/new)):
   - **Name**: `DATABASE_URL`
   - **Secret**: connection string-ul de la pasul 1
   - **Add secret**
3. **Dry-run, înainte de orice scriere:** **Actions → sync → Run workflow**
   ([link direct](https://github.com/Florin14/league-data-hub/actions/workflows/sync.yml)),
   branch `master`, bifează **dry_run**, **Run workflow**.
   - `db:migrate` creează schemele `hub` și `api` și rolul `hub_reader`.
     Tabelele aplicației nu se schimbă.
   - `sync` face tot sync-ul și îl **anulează** la final. În log vezi:
     ```
     liga „DIVIZIA A 2026-2027” găsită în aplicație (id 7)     ← sau „ligă nouă”
     echipă legată (echipa marcată isDefault): „FC BASE CAMP” → „FC Base Camp”
     echipă legată (după nume): „ACS STRANIERII 2009” → „Stranierii CJ” (id 16)
     echipă nouă în aplicație: „UST Cluj”, din „UST CLUJ”
     DRY-RUN, nimic scris. S-ar fi 71 meciuri create, 2 actualizate (3 existau deja ...)
     ```
   **Citește lista.** Dacă liga sau o echipă e greșită, corecteaz-o din
   **SQL Editor** în Neon (vezi „Corecturi” mai jos) și rulează din nou
   dry-run-ul.
4. Când lista e bună: **Run workflow** fără dry_run. De acum cron-ul rulează
   singur la 23:30 și la 07:00 ora României (vara cu o oră mai târziu; GitHub
   poate întârzia câteva minute). Dacă o rulare eșuează, primești email.

Documentație: [Secrete în GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions),
[Rulare manuală](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/manually-running-a-workflow).

### Pasul 3. Rolul read-only pentru API

1. Generează o parolă. În PowerShell:
   ```powershell
   $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | % { $_.ToString('x2') }) -join ''
   ```
   Iese un șir de 48 de caractere hex, care nu trebuie codat în URL.
2. Neon → **SQL Editor**, branch `development`, baza aplicației. Rulează, cu
   parola ta în loc de `PAROLA`:
   ```sql
   create role hub_api login password 'PAROLA' in role hub_reader;
   alter role hub_api set default_transaction_read_only = on;
   ```
3. Connection string-ul lui: **Connect**, ca la pasul 1, dar cu **Connection
   pooling pornit** (apare `-pooler` în host). Înlocuiește `neondb_owner:npg_xxxx`
   cu `hub_api:PAROLA`:
   ```
   postgresql://hub_api:PAROLA@ep-cool-name-12345678-pooler.eu-central-1.aws.neon.tech/<baza>?sslmode=require
   ```
   Neon nu știe parola rolurilor create din SQL, de aceea o pui tu.

### Pasul 4. API-ul pe Vercel

1. [vercel.com/new](https://vercel.com/new) → **Import Git Repository**. Dacă
   `league-data-hub` nu apare: **Adjust GitHub App Permissions** și dă acces la
   repo.
2. **Configure Project**:
   - **Framework Preset**: *Other*. Restul vine din `vercel.json`.
   - **Environment Variables**: `DATABASE_URL_READONLY` = connection string-ul
     de la pasul 3. **Nu** pune `DATABASE_URL` aici.
   - **Deploy**.
3. Verifică (adresa e pe pagina proiectului, la **Domains**):
   - `/api/v1/competitions`: `last_status` e `"ok"`, iar `league_id` e liga din
     aplicație;
   - `/api/v1/feed`: meciurile și clasamentul.

Documentație: [Environment variables pe Vercel](https://vercel.com/docs/environment-variables).

### Pasul 5. Site-ul Base Camp

1. Proiectul Vercel al site-ului → **Settings → Environment Variables**:
   `VITE_DATA_API_URL` = adresa API-ului, fără `/` la final, pentru Production și
   Preview.
2. **Deployments** → ultimul deploy → **⋯ → Redeploy** (Vite citește variabila
   la build).
3. Local: `.env.local` în site, cu aceeași linie. Adresa API-ului nu e un secret.

Site-ul afișează numele echipelor din aplicație și caută siglele după nume în
`src/data/teams.ts`. Unde numele diferă (ex. „Stranierii CJ”), pune sigla în
`hub.team_meta.crest_url` sau aliniază numele.

## Date pentru site-uri

Site-urile nu mai au meciuri, clasamente sau lot în cod. `/api/v1/feed` le dă pe toate:

- **Lotul** = jucătorii echipei marcate `isDefault` în aplicație, cu statisticile ei. Ce aplicația nu are (vârstă, înălțime, picior, căpitan, poză pentru site, numele afișat) stă în `hub.player_profiles`, legat automat după nume la fiecare sync. Un jucător nou se adaugă în aplicație; profilul e opțional.
- **Siglele**: `hub.team_meta.crest_url` (completat din `hub.team_seed`), altfel sigla din aplicație, altfel cea implicită.
- **AJM** (`ajm-2026-2027`) nu are sursă externă: meciurile se introduc în aplicație, în liga „AJM CLUJ 2026-2027” (o găsește sau o creează sync-ul). Etapele 1–2, care erau în codul site-ului, se importă o singură dată: **Actions → import → Run workflow** (întâi cu dry_run, apoi fără). Clasamentul AJM e cel calculat de aplicație.

## Corecturi (Neon → SQL Editor)

```sql
-- Ce a legat sync-ul:
select l.external_id, l.source_name, t.name, l.linked_by
from hub.team_links l join public.teams t on t.id = l.team_id order by t.name;

-- Liga e alta decât cea găsită sau creată:
update hub.competitions set league_id = <id> where id = 'ats-a-2026-2027';

-- O echipă din sursă trebuie legată de altă echipă din aplicație:
update hub.team_links set team_id = <id>, linked_by = 'manual'
where source = 'ats' and external_id = '<id ATS>';

-- Abrevierea sau sigla afișată pe site:
update hub.team_meta set short = 'STR', crest_url = 'https://...' where team_id = <id>;

-- Profilul unui jucător (pentru site):
update hub.player_profiles set player_id = <id>, captain = true where name = 'Bogdan Tiut';

-- Ultimele rulări și atenționările lor:
select started_at, status, matches_changed, warnings, error
from hub.sync_runs order by started_at desc limit 5;
```

Dacă schimbi o legătură de echipă după un sync real, următorul sync mută
meciurile pe echipa corectă. Echipa creată greșit rămâne însă în aplicație, cu
rândurile ei din `league_teams` și `ranking`, și trebuie ștearsă de mână. De
aceea e mai simplu să corectezi legăturile **înainte** de primul sync real, pe
baza dry-run-ului.

## Comenzi

```bash
npm run sync:dry                  # cu DATABASE_URL: tot sync-ul, apoi anulat; fără: doar citește sursa
npm run sync:dry -- --out s.json  # plus tot ce a citit, într-un fișier
npm run sync                      # citește și scrie în bază
npm run sync -- --competition ats-a-2026-2027
npm run db:migrate                # aplică migrările noi din db/migrations
npm run api:dev                   # API-ul local pe :8787, cu DATABASE_URL_READONLY din .env
npm test                          # parserul ATS și maparea în formatul aplicației
npm run typecheck
```

Variabilele vin din mediu. Pentru rulare locală, opțional, copiază
`.env.example` în `.env` (e în `.gitignore`).

## Adăugări frecvente

**Divizia B1 sau B2 de la ATS:** pe `www.alltimesport.ro`, B1 are
`league_id=30` / `divizia=2`, iar B2 `league_id=31` / `divizia=3`.

```sql
insert into hub.competitions
  (id, site_code, name, season, source, source_config, league_name, tournament_name)
values ('ats-b1-2026-2027', null, 'ATS Divizia B1', '2026-2027', 'ats',
        '{"baseUrl":"https://www.alltimesport.ro","leagueId":30,"standingsDivizia":2}',
        'DIVIZIA B1 2026-2027', 'CAMPIONATUL FIRMELOR ATS');
```

`site_code = null`: meciurile intră în aplicație și în `/api/v1/matches`, dar
nu și în feed-ul site-ului Base Camp.

**Sezon nou:** `active = false` pe sezonul vechi și un rând nou, cu
`league_name` noul sezon. Sezoanele trecute ATS sunt pe subdomenii
(`ats2025-2026.alltimesport.ro`), cu alte `league_id`.

**O sursă nouă (alt site sau un API):** un folder nou în `src/sources/`, cu un
`SourceAdapter` care întoarce un `SourceSnapshot` (vezi `src/types.ts`). Îl
înregistrezi în `src/sources/index.ts`, apoi adaugi competiția în
`hub.competitions`. Pentru scraping, salvează o pagină în `test/fixtures/` și
scrie teste pe ea, ca la ATS.

**O rută nouă în API:** un view nou în schema `api` (migrare nouă în
`db/migrations`, care se încheie cu `grant select ... to hub_reader`), o funcție
în `src/api/handlers.ts` și un fișier de 5 rânduri în `api/v1/`.

## Politețe față de surse

Cel mult două rulări pe zi și două cereri pe competiție, cu o pauză de 1,5 s
între cereri. `robots.txt` de pe alltimesport.ro permite accesul.

-- =====================================================================
-- Hub-ul trăiește în aceeași bază cu aplicația football_tracking și scrie
-- direct în tabelele ei (schema `public`: teams, leagues, league_teams,
-- matches, ranking). Structura acelor tabele e a aplicației (Alembic) și
-- hub-ul nu o modifică.
--
-- Schema `hub` ține doar ce îi trebuie hub-ului: ce competiții urmărește,
-- legăturile id-din-sursă → id-din-aplicație, clasamentul oficial al sursei
-- și jurnalul rulărilor. Alembic-ul aplicației nu se uită în schema asta.
-- =====================================================================

create schema if not exists hub;

-- ---------- Competiții ----------
-- Fiecare rând e o competiție dintr-un sezon, citită dintr-o sursă și scrisă
-- într-o ligă a aplicației (public.leagues).
create table if not exists hub.competitions (
  id              text primary key,                 -- ex. 'ats-a-2026-2027'
  -- Codul sub care o vede site-ul Base Camp (CompetitionId: 'ajm' | 'ats').
  site_code       text,
  name            text not null,
  season          text not null,                    -- '2026-2027', ca în public.leagues
  source          text not null,                    -- adaptorul: 'ats', ...
  source_config   jsonb not null default '{}'::jsonb,
  -- Liga din aplicație. Dacă e null, primul sync o caută după nume în
  -- turneul `tournament_name` și, dacă nu există, le creează.
  league_id       bigint references public.leagues (id) on delete set null,
  league_name     text not null,
  tournament_name text not null,
  active          boolean not null default true,
  last_synced_at  timestamptz,
  created_at      timestamptz not null default now()
);

-- Un singur sezon activ pe cod, altfel site-ul ar amesteca sezoane.
create unique index if not exists competitions_site_code_active
  on hub.competitions (site_code) where active and site_code is not null;

-- ---------- Echipe ----------
-- Sugestii pentru echipele unei surse: numele sub care să fie căutate sau
-- create în aplicație, abrevierea pentru site și, pentru echipa noastră,
-- legătura cu echipa marcată `isDefault` în aplicație.
create table if not exists hub.team_hints (
  source       text not null,
  external_id  text not null,
  name         text,
  short        text,
  is_default   boolean not null default false,
  primary key (source, external_id)
);

-- Echipa din sursă → echipa din aplicație. Se completează la primul sync
-- și se poate corecta de mână (update hub.team_links set team_id = ...).
create table if not exists hub.team_links (
  source       text not null,
  external_id  text not null,
  team_id      bigint not null references public.teams (id) on delete cascade,
  -- Numele exact din sursă, la ultima citire.
  source_name  text,
  -- Cum a fost găsită: 'default' (echipa noastră), 'name' (după nume) sau
  -- 'created' (nu exista, a creat-o sync-ul).
  linked_by    text not null,
  created_at   timestamptz not null default now(),
  primary key (source, external_id)
);

-- Ce afișează site-urile în plus față de aplicație.
create table if not exists hub.team_meta (
  team_id    bigint primary key references public.teams (id) on delete cascade,
  short      text not null,
  crest_url  text
);

-- ---------- Meciuri ----------
-- Meciul din sursă → meciul din aplicație, plus ce aplicația nu știe să
-- țină (amânare, adresa din sursă, textul brut).
create table if not exists hub.match_links (
  source          text not null,
  external_id     text not null,
  match_id        bigint not null unique references public.matches (id) on delete cascade,
  competition_id  text not null references hub.competitions (id) on delete cascade,
  postponed       boolean not null default false,
  forfeit         boolean not null default false,
  source_url      text,
  raw             jsonb,
  first_seen_at   timestamptz not null default now(),
  -- Ultima schimbare reală venită din sursă (scor, dată, loc...).
  updated_at      timestamptz not null default now(),
  primary key (source, external_id)
);

-- ---------- Clasamentul oficial ----------
-- Așa cum îl publică sursa (cu departajări și penalizări), înlocuit complet la
-- fiecare sync. Clasamentul aplicației (public.ranking) e recalculat separat,
-- din meciuri, cu aceeași formulă ca aplicația.
create table if not exists hub.standings (
  competition_id  text not null references hub.competitions (id) on delete cascade,
  phase           text not null default 'regular' check (phase in ('regular', 'playoff', 'playout')),
  position        integer not null,
  team_id         bigint not null references public.teams (id) on delete cascade,
  played          integer not null,
  won             integer not null,
  drawn           integer not null,
  lost            integer not null,
  goals_for       integer not null,
  goals_against   integer not null,
  points          integer not null,
  updated_at      timestamptz not null default now(),
  primary key (competition_id, phase, team_id)
);

-- ---------- Jurnalul rulărilor ----------
create table if not exists hub.sync_runs (
  id              bigint generated always as identity primary key,
  competition_id  text references hub.competitions (id) on delete set null,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  status          text not null default 'running' check (status in ('running', 'ok', 'error')),
  matches_seen    integer,
  matches_changed integer,
  standings_rows  integer,
  warnings        jsonb not null default '[]'::jsonb,
  error           text
);

-- ---------- Acces ----------
-- Nimeni în afară de proprietar (conexiunea sync-ului) nu atinge schema direct.
revoke all on schema hub from public;
revoke all on all tables in schema hub from public;

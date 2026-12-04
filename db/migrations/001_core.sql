-- =====================================================================
-- Tabelele centrale, în schema `hub`. Le scrie doar sync-ul (DATABASE_URL,
-- rolul proprietar). API-ul public citește exclusiv view-urile din schema
-- `api` (vezi 002), cu un rol care nu are acces la `hub`.
-- =====================================================================

create schema if not exists hub;

-- ---------- Echipe ----------
-- O singură echipă poate apărea în mai multe surse, sub nume diferite
-- („FC BASE CAMP” pe ATS, „Base Camp” în altă parte): `name` e numele de
-- afișare, iar legătura cu fiecare sursă e în `team_aliases`.
create table if not exists hub.teams (
  id          bigint generated always as identity primary key,
  name        text not null unique,
  short       text not null,
  crest_url   text,
  -- Creată automat de sync, cu nume ghicit; de verificat de un om.
  needs_review boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists hub.team_aliases (
  source       text not null,
  external_id  text not null,
  team_id      bigint not null references hub.teams (id) on delete cascade,
  -- Numele exact din sursă, la ultima citire.
  source_name  text,
  primary key (source, external_id)
);

-- ---------- Competiții ----------
-- Fiecare rând e o competiție dintr-un sezon, de citit dintr-o sursă.
-- Pentru o divizie sau un sezon nou se adaugă un rând; codul nu se schimbă.
create table if not exists hub.competitions (
  id             text primary key,                 -- ex. 'ats-a-2026-2027'
  -- Codul sub care o vede site-ul Base Camp (CompetitionId: 'ajm' | 'ats').
  site_code      text,
  name           text not null,
  season         text not null,
  source         text not null,                    -- adaptorul: 'ats', ...
  source_config  jsonb not null default '{}'::jsonb,
  active         boolean not null default true,
  last_synced_at timestamptz,
  created_at     timestamptz not null default now()
);

-- Un singur sezon activ pe cod, altfel site-ul ar amesteca sezoane.
create unique index if not exists competitions_site_code_active
  on hub.competitions (site_code) where active and site_code is not null;

-- ---------- Meciuri ----------
create table if not exists hub.matches (
  id              bigint generated always as identity primary key,
  competition_id  text not null references hub.competitions (id) on delete cascade,
  source          text not null,
  external_id     text not null,
  round           text not null,
  round_number    integer,
  kickoff         timestamptz,
  postponed       boolean not null default false,
  forfeit         boolean not null default false,
  venue           text,
  home_team_id    bigint not null references hub.teams (id),
  away_team_id    bigint not null references hub.teams (id),
  home_score      integer,
  away_score      integer,
  -- Scris de mână (cronica meciului). Sync-ul nu îl suprascrie niciodată.
  report          text,
  source_url      text,
  -- Câmpurile așa cum au fost citite, pentru depanare.
  raw             jsonb,
  first_seen_at   timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (source, external_id)
);

create index if not exists matches_competition_kickoff on hub.matches (competition_id, kickoff);
create index if not exists matches_home_team on hub.matches (home_team_id);
create index if not exists matches_away_team on hub.matches (away_team_id);

-- ---------- Clasamente ----------
-- Clasamentul oficial al sursei (include neprezentări, penalizări), înlocuit
-- complet la fiecare sync. Forma (ultimele 5) se calculează în view.
create table if not exists hub.standings (
  competition_id  text not null references hub.competitions (id) on delete cascade,
  phase           text not null default 'regular' check (phase in ('regular', 'playoff', 'playout')),
  position        integer not null,
  team_id         bigint not null references hub.teams (id),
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

-- ---------- updated_at ----------
create or replace function hub.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists teams_touch on hub.teams;
create trigger teams_touch before update on hub.teams
  for each row execute function hub.touch_updated_at();

-- Pe meciuri, updated_at se schimbă doar când se schimbă ceva vizibil, ca
-- „ultima actualizare” de pe site să însemne o schimbare reală.
create or replace function hub.touch_match_updated_at()
returns trigger
language plpgsql
as $$
begin
  if (new.round, new.kickoff, new.postponed, new.forfeit, new.venue,
      new.home_team_id, new.away_team_id, new.home_score, new.away_score, new.report)
     is distinct from
     (old.round, old.kickoff, old.postponed, old.forfeit, old.venue,
      old.home_team_id, old.away_team_id, old.home_score, old.away_score, old.report)
  then
    new.updated_at = now();
  else
    new.updated_at = old.updated_at;
  end if;
  return new;
end;
$$;

drop trigger if exists matches_touch on hub.matches;
create trigger matches_touch before update on hub.matches
  for each row execute function hub.touch_match_updated_at();

-- ---------- Acces ----------
-- Nimeni în afară de proprietar (conexiunea sync-ului) nu atinge schema direct.
revoke all on schema hub from public;
revoke all on all tables in schema hub from public;

-- =====================================================================
-- Ce poate citi API-ul public. View-urile din schema `api` rulează cu
-- drepturile proprietarului, deci citesc din `public` și `hub` fără ca rolul
-- API-ului să aibă acces la tabele. Rolul `hub_reader` primește doar SELECT
-- pe ele.
--
-- Se publică doar ligile urmărite de hub (hub.competitions), cu toate
-- meciurile lor: și cele aduse de sync, și cele adăugate de mână în aplicație.
-- =====================================================================

create schema if not exists api;

-- ---------- Forma comună, internă ----------

-- Meciurile ligilor urmărite, cu ora ca timestamptz. Aplicația ține ora
-- locală (Europe/Bucharest) fără fus orar, iar neprezentările au data
-- 2000-01-01 (convenția din frontend) sau 1970-01-01 (importul din Excel).
create or replace view hub.v_matches as
select
  m.id,
  c.id                                              as competition_id,
  c.site_code,
  c.name                                            as competition_name,
  c.season,
  c.active                                          as competition_active,
  m.round,
  coalesce(l.forfeit, false)
    or m."timestamp"::date in (date '2000-01-01', date '1970-01-01')
                                                    as forfeit,
  coalesce(l.postponed, false)                      as postponed,
  m."timestamp",
  nullif(m._location, '')                           as venue,
  m.team1_id                                        as home_team_id,
  m.team2_id                                        as away_team_id,
  m.score_team1                                     as home_score,
  m.score_team2                                     as away_score,
  m.state::text                                     as state,
  m.youtube_url,
  l.source,
  l.source_url,
  l.updated_at
from hub.competitions c
join public.matches m on m.league_id = c.league_id
left join hub.match_links l on l.match_id = m.id;

-- Echipele, cu abrevierea pentru site (din hub.team_meta, altfel primele 3
-- litere din nume).
create or replace view hub.v_teams as
select
  t.id,
  t.name,
  coalesce(tm.short, upper(left(regexp_replace(t.name, '[^[:alnum:]]', '', 'g'), 3))) as short,
  tm.crest_url
from public.teams t
left join hub.team_meta tm on tm.team_id = t.id;

-- Clasamentul oficial al sursei; dacă sursa nu publică unul, cel calculat de
-- aplicație (public.ranking).
create or replace view hub.v_standings as
select
  s.competition_id, s.phase, s.position, s.team_id,
  s.played, s.won, s.drawn, s.lost, s.goals_for, s.goals_against, s.points,
  s.updated_at
from hub.standings s
union all
select
  c.id,
  'regular',
  (row_number() over (
    partition by c.id
    order by r.points desc, r.goals_scored - r.goals_conceded desc, r.goals_scored desc, t.name
  ))::int,
  r.team_id,
  r.games_played, r.games_won, r.games_tied, r.games_lost,
  r.goals_scored, r.goals_conceded, r.points,
  c.last_synced_at
from hub.competitions c
join public.ranking r on r."leagueId" = c.league_id
join public.teams t on t.id = r.team_id
where not exists (select 1 from hub.standings s where s.competition_id = c.id);

-- ---------- Feed-ul site-ului Base Camp ----------
-- Forma pe care o așteaptă basecamp-team-website (src/data/remote.ts). Apar
-- doar competițiile active care au `site_code`.

create or replace view api.feed_matches as
select
  m.site_code || '-' || m.id                          as id,
  m.site_code                                         as competition,
  coalesce('Etapa ' || m.round, '')                   as round,
  case
    when m.forfeit or m.postponed then null
    else m."timestamp" at time zone 'Europe/Bucharest'
  end                                                 as kickoff,
  m.postponed,
  case
    when m.forfeit then 'Neprezentare'
    else coalesce(m.venue, 'Locație de stabilit')
  end                                                 as venue,
  h.name  as home_name,  h.short as home_short,  h.crest_url as home_crest,
  a.name  as away_name,  a.short as away_short,  a.crest_url as away_crest,
  m.home_score,
  m.away_score,
  null::text                                          as report,
  m.updated_at
from hub.v_matches m
join hub.v_teams h on h.id = m.home_team_id
join hub.v_teams a on a.id = m.away_team_id
where m.competition_active and m.site_code is not null;

create or replace view api.feed_standings as
select
  c.site_code       as competition,
  s.phase,
  s.position,
  t.name            as team,
  t.short,
  s.played,
  s.won,
  s.drawn,
  s.lost,
  s.goals_for,
  s.goals_against,
  s.points,
  coalesce(f.form, '{}')  as form,
  s.updated_at
from hub.v_standings s
join hub.competitions c on c.id = s.competition_id
join hub.v_teams t on t.id = s.team_id
left join lateral (
  -- Ultimele 5 meciuri jucate, cel mai recent la final: V / E / Î.
  select array_agg(r.result order by r."timestamp") as form
  from (
    select
      m."timestamp",
      case
        when m.home_score = m.away_score then 'E'
        when (m.home_team_id = s.team_id) = (m.home_score > m.away_score) then 'V'
        else 'Î'
      end as result
    from hub.v_matches m
    where m.competition_id = s.competition_id
      and m.home_score is not null
      and m.away_score is not null
      and s.team_id in (m.home_team_id, m.away_team_id)
    order by m."timestamp" desc
    limit 5
  ) r
) f on true
where c.active and c.site_code is not null;

-- ---------- Pentru orice site sau aplicație ----------

create or replace view api.competitions as
select
  c.id,
  c.name,
  c.season,
  c.active,
  c.league_id::int  as league_id,
  c.last_synced_at,
  r.status          as last_status,
  r.finished_at     as last_run_at
from hub.competitions c
left join lateral (
  select status, finished_at
  from hub.sync_runs
  where competition_id = c.id
  order by started_at desc
  limit 1
) r on true;

-- Echipele din ligile urmărite.
create or replace view api.teams as
select t.id::int as id, t.name, t.short, t.crest_url
from hub.v_teams t
where exists (
  select 1
  from public.league_teams lt
  join hub.competitions c on c.league_id = lt.league_id
  where lt.team_id = t.id
);

create or replace view api.matches as
select
  m.id::int           as id,
  m.competition_id,
  m.competition_name,
  m.season,
  m.competition_active,
  m.round,
  case
    when m.forfeit or m.postponed then null
    else m."timestamp" at time zone 'Europe/Bucharest'
  end                 as kickoff,
  m.postponed,
  m.forfeit,
  m.venue,
  m.home_team_id::int as home_team_id,
  h.name              as home_name,
  h.short             as home_short,
  h.crest_url         as home_crest,
  m.away_team_id::int as away_team_id,
  a.name              as away_name,
  a.short             as away_short,
  a.crest_url         as away_crest,
  m.home_score,
  m.away_score,
  m.state,
  m.youtube_url,
  m.source,
  m.source_url,
  m.updated_at
from hub.v_matches m
join hub.v_teams h on h.id = m.home_team_id
join hub.v_teams a on a.id = m.away_team_id;

create or replace view api.standings as
select
  s.competition_id,
  c.name            as competition_name,
  c.season,
  s.phase,
  s.position,
  s.team_id::int    as team_id,
  t.name            as team,
  t.short,
  t.crest_url       as crest,
  s.played, s.won, s.drawn, s.lost,
  s.goals_for, s.goals_against, s.points,
  s.updated_at
from hub.v_standings s
join hub.competitions c on c.id = s.competition_id
join hub.v_teams t on t.id = s.team_id;

-- ---------- Rolul de citire ----------
-- Rolul cu care se conectează API-ul îl creezi o singură dată, cu parola ta
-- (vezi README):
--   create role hub_api login password '<parolă lungă>' in role hub_reader;
--   alter role hub_api set default_transaction_read_only = on;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hub_reader') then
    create role hub_reader nologin;
  end if;
end;
$$;

revoke all on schema api from public;
revoke all on all tables in schema api from public;
grant usage on schema api to hub_reader;
grant select on all tables in schema api to hub_reader;

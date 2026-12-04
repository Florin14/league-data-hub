-- =====================================================================
-- Ce poate citi API-ul public. Views-urile din schema `api` rulează cu
-- drepturile proprietarului, deci citesc din `hub` fără ca rolul API-ului
-- să aibă acces la tabele. Rolul `hub_reader` primește doar SELECT pe ele.
-- =====================================================================

create schema if not exists api;

-- ---------- Feed-ul site-ului Base Camp ----------
-- Forma pe care o așteaptă basecamp-team-website (src/data/remote.ts). Apar
-- doar competițiile active care au `site_code`.

create or replace view api.feed_matches as
select
  c.id || '-' || m.external_id                       as id,
  c.site_code                                         as competition,
  m.round,
  m.kickoff,
  m.postponed,
  case
    when m.forfeit then 'Neprezentare'
    else coalesce(nullif(m.venue, ''), 'Locație de stabilit')
  end                                                 as venue,
  h.name  as home_name,  h.short as home_short,  h.crest_url as home_crest,
  a.name  as away_name,  a.short as away_short,  a.crest_url as away_crest,
  m.home_score,
  m.away_score,
  m.report,
  m.updated_at
from hub.matches m
join hub.competitions c on c.id = m.competition_id
join hub.teams h on h.id = m.home_team_id
join hub.teams a on a.id = m.away_team_id
where c.active and c.site_code is not null;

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
from hub.standings s
join hub.competitions c on c.id = s.competition_id
join hub.teams t on t.id = s.team_id
left join lateral (
  -- Ultimele 5 meciuri jucate, cel mai recent la final: V / E / Î.
  select array_agg(r.result order by r.kickoff) as form
  from (
    select
      m.kickoff,
      case
        when m.home_score = m.away_score then 'E'
        when (m.home_team_id = s.team_id) = (m.home_score > m.away_score) then 'V'
        else 'Î'
      end as result
    from hub.matches m
    where m.competition_id = s.competition_id
      and m.home_score is not null
      and m.away_score is not null
      and m.kickoff is not null
      and s.team_id in (m.home_team_id, m.away_team_id)
    order by m.kickoff desc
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

create or replace view api.teams as
select id::int as id, name, short, crest_url
from hub.teams;

create or replace view api.matches as
select
  m.id::int           as id,
  m.competition_id,
  c.name              as competition_name,
  c.season,
  c.active            as competition_active,
  m.round,
  m.round_number,
  m.kickoff,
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
  m.report,
  m.source,
  m.source_url,
  m.updated_at
from hub.matches m
join hub.competitions c on c.id = m.competition_id
join hub.teams h on h.id = m.home_team_id
join hub.teams a on a.id = m.away_team_id;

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
from hub.standings s
join hub.competitions c on c.id = s.competition_id
join hub.teams t on t.id = s.team_id;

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

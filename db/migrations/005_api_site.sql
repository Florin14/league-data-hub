-- =====================================================================
-- Tot ce afișează site-urile echipei, din baza comună: lotul cu statisticile
-- din aplicație, echipa noastră, siglele și avatarele. Coloanele noi din
-- view-urile existente sunt adăugate la final (cerință a `create or replace`).
-- =====================================================================

-- Echipele, cu sigla din aplicație (teams.logo) dacă există și cu echipa
-- noastră marcată (isDefault).
create or replace view hub.v_teams as
select
  t.id,
  t.name,
  coalesce(tm.short, upper(left(regexp_replace(t.name, '[^[:alnum:]]', '', 'g'), 3))) as short,
  tm.crest_url,
  coalesce(length(t.logo), 0) > 0                   as has_logo,
  coalesce(t."isDefault", false)                    as is_us
from public.teams t
left join hub.team_meta tm on tm.team_id = t.id;

-- ---------- Feed ----------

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
  m.updated_at,
  h.id::int     as home_team_id,
  a.id::int     as away_team_id,
  h.has_logo    as home_has_logo,
  a.has_logo    as away_has_logo,
  h.is_us       as home_is_us,
  a.is_us       as away_is_us,
  m.youtube_url as live_url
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
  s.updated_at,
  t.id::int         as team_id,
  t.is_us,
  t.crest_url       as crest,
  t.has_logo
from hub.v_standings s
join hub.competitions c on c.id = s.competition_id
join hub.v_teams t on t.id = s.team_id
left join lateral (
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

-- ---------- Echipa noastră ----------

create or replace view api.club as
select t.id::int as id, t.name, t.short, t.crest_url, t.has_logo
from hub.v_teams t
where t.is_us;

-- Lotul echipei noastre: jucătorii din aplicație, cu statisticile ei și cu
-- detaliile de profil din hub.player_profiles. Fără email, rating sau alte
-- date interne.
create or replace view api.players as
select
  p.id::int                                           as id,
  u.name,
  coalesce(p.shirt_number, pp.number)                 as number,
  coalesce(p.position::text, pp.position)             as position,
  to_char(pp.birth_date, 'YYYY-MM-DD')                as birth_date,
  pp.height_cm,
  pp.foot,
  pp.nationality,
  pp.joined,
  coalesce(pp.captain, false)                         as captain,
  pp.photo_url,
  coalesce(length(p.avatar), 0) > 0                   as has_avatar,
  (select count(*) from public.attendances a
    where a."playerId" = p.id and a.scope = 'MATCH' and a.status = 'PRESENT')::int as appearances,
  (select count(*) from public.goals g where g."playerId" = p.id)::int           as goals,
  (select count(*) from public.goals g where g.assist_player_id = p.id)::int     as assists,
  (select count(*) from public.cards c
    where c."playerId" = p.id and c.card_type = 'YELLOW')::int                    as yellow_cards,
  (select count(*) from public.cards c
    where c."playerId" = p.id and c.card_type = 'RED')::int                       as red_cards,
  -- Numele afișat pe site (din profil), dacă diferă de cel din aplicație.
  pp.name                                             as display_name
from public.players p
join public.users u on u.id = p.id
join public.teams t on t.id = p."teamId"
left join hub.player_profiles pp on pp.player_id = p.id
where coalesce(t."isDefault", false)
  and not u."isDeleted"
  and not coalesce(pp.hidden, false);

-- ---------- Imagini ----------
-- Aplicația ține siglele și avatarele ca text base64 în coloane bytea. Se
-- publică doar siglele echipelor din ligile urmărite și avatarele lotului.

create or replace view api.team_logos as
select t.id::int as id, t.logo
from public.teams t
where coalesce(length(t.logo), 0) > 0
  and (
    coalesce(t."isDefault", false)
    or exists (
      select 1 from public.league_teams lt
      join hub.competitions c on c.league_id = lt.league_id
      where lt.team_id = t.id
    )
  );

create or replace view api.player_avatars as
select p.id::int as id, p.avatar
from public.players p
where coalesce(length(p.avatar), 0) > 0
  and p.id in (select id from api.players);

revoke all on all tables in schema api from public;
grant select on all tables in schema api to hub_reader;

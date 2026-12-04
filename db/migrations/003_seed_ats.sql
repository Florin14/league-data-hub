-- =====================================================================
-- Configurația inițială: ATS Divizia A 2026/2027 și echipele ei.
--
-- Numele echipelor sunt cele din basecamp-team-website/src/data/teams.ts,
-- ca site-ul să găsească siglele și să recunoască meciurile clubului.
-- Echipele noi apărute în sursă sunt create automat de sync, cu
-- `needs_review = true`; corectează-le numele aici sau direct în tabel.
-- =====================================================================

insert into hub.competitions (id, site_code, name, season, source, source_config)
values (
  'ats-a-2026-2027',
  'ats',
  'ATS Divizia A',
  '2026/2027',
  'ats',
  '{
     "baseUrl": "https://www.alltimesport.ro",
     "leagueId": 29,
     "standingsDivizia": 1
   }'::jsonb
)
on conflict (id) do update set
  site_code     = excluded.site_code,
  name          = excluded.name,
  season        = excluded.season,
  source        = excluded.source,
  source_config = excluded.source_config;

with seed (ats_id, source_name, name, short) as (
  values
    ('96',  'FC BASE CAMP',                     'FC Base Camp',                     'BSC'),
    ('166', 'CS LUCEAFARUL CLUJ',               'CS Luceafărul Cluj',               'LUC'),
    ('10',  'UN-DOI.RO',                        'UN-DOI.RO',                        'UND'),
    ('149', 'ACS LION CUBS',                    'ACS Lion Cubs',                    'LIO'),
    ('45',  'ACS STRANIERII 2009',              'ACS Stranierii 2009',              'STR'),
    ('136', 'ACS HNH CLUJ',                     'AS HNH Cluj-Napoca',               'HNH'),
    ('97',  'ASOCIATIA CLUB SPORTIV DIVG CLUJ', 'Asociația Club Sportiv DIVG Cluj', 'DIV'),
    ('99',  'CVB ENGINEERING',                  'CVB Engineering',                  'CVB'),
    ('176', 'UST CLUJ',                         'UST Cluj',                         'UST'),
    ('32',  'TRANSILVANIA FC',                  'Transilvania FC',                  'TRA'),
    ('4',   'ASOCIATIA SPORTIVA AROBS',         'Asociația Sportivă AROBS',         'ARO'),
    ('174', 'FC EAGLES CLUJ',                   'FC Eagles Cluj',                   'EAG'),
    ('2',   'SAFETY GROUP',                     'Safety Group',                     'SAF'),
    ('183', 'AMARENA',                          'Amarena',                          'AMA')
),
inserted as (
  insert into hub.teams (name, short)
  select name, short from seed
  on conflict (name) do update set short = excluded.short
  returning id, name
)
insert into hub.team_aliases (source, external_id, team_id, source_name)
select 'ats', s.ats_id, i.id, s.source_name
from seed s
join inserted i on i.name = s.name
on conflict (source, external_id) do update set
  team_id     = excluded.team_id,
  source_name = excluded.source_name;

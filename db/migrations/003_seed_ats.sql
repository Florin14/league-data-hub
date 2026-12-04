-- =====================================================================
-- Configurația inițială: ATS Divizia A 2026-2027 și echipele ei.
--
-- league_name / tournament_name: liga din aplicație în care se scriu
-- meciurile. Dacă la tine are alt nume, pune id-ul ei direct:
--   update hub.competitions set league_id = <id> where id = 'ats-a-2026-2027';
--
-- Numele din team_hints sunt cele din basecamp-team-website/src/data/teams.ts.
-- Sync-ul caută întâi o echipă din aplicație cu numele ăsta sau cu numele din
-- sursă (fără diacritice, prefixe ca ACS/FC sau orașe); dacă nu găsește, o
-- creează cu numele ăsta.
-- =====================================================================

insert into hub.competitions
  (id, site_code, name, season, source, source_config, league_name, tournament_name)
values (
  'ats-a-2026-2027',
  'ats',
  'ATS Divizia A',
  '2026-2027',
  'ats',
  '{
     "baseUrl": "https://www.alltimesport.ro",
     "leagueId": 29,
     "standingsDivizia": 1
   }'::jsonb,
  'DIVIZIA A 2026-2027',
  'CAMPIONATUL FIRMELOR ATS'
)
on conflict (id) do nothing;

insert into hub.team_hints (source, external_id, name, short, is_default)
values
  ('ats', '96',  'FC Base Camp',                     'BSC', true),
  ('ats', '166', 'CS Luceafărul Cluj',               'LUC', false),
  ('ats', '10',  'UN-DOI.RO',                        'UND', false),
  ('ats', '149', 'ACS Lion Cubs',                    'LIO', false),
  ('ats', '45',  'ACS Stranierii 2009',              'STR', false),
  ('ats', '136', 'AS HNH Cluj-Napoca',               'HNH', false),
  ('ats', '97',  'Asociația Club Sportiv DIVG Cluj', 'DIV', false),
  ('ats', '99',  'CVB Engineering',                  'CVB', false),
  ('ats', '176', 'UST Cluj',                         'UST', false),
  ('ats', '32',  'Transilvania FC',                  'TRA', false),
  ('ats', '4',   'Asociația Sportivă AROBS',         'ARO', false),
  ('ats', '174', 'FC Eagles Cluj',                   'EAG', false),
  ('ats', '2',   'Safety Group',                     'SAF', false),
  ('ats', '183', 'Amarena',                          'AMA', false)
on conflict (source, external_id) do nothing;

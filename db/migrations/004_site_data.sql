-- =====================================================================
-- Datele pe care site-urile le afișau din cod și care stau acum în baza
-- comună. Aplicația rămâne sursa pentru lot (public.players), statistici
-- (goals, attendances, cards), echipe și sigle (teams.logo). Aici stă doar ce
-- aplicația nu are: detaliile de profil afișate pe site și siglele/abrevierile
-- implicite ale echipelor.
-- =====================================================================

-- ---------- Competiții fără sursă externă ----------
-- `source` null: meciurile se introduc în aplicație (sau se importă o dată cu
-- `npm run import`), iar hub-ul doar le publică. Clasamentul e cel calculat de
-- aplicație (public.ranking).
alter table hub.competitions alter column source drop not null;

-- ---------- Afișarea echipelor ----------
-- Abrevierea și sigla implicită, după nume. Sync-ul le copiază în
-- hub.team_meta pentru echipele din ligile urmărite care nu au încă una; o
-- siglă încărcată în aplicație (teams.logo) are oricum prioritate.
-- `crest_url` poate fi o adresă completă sau o cale de pe site (/img/...).
create table if not exists hub.team_seed (
  name       text primary key,
  short      text not null,
  crest_url  text
);

insert into hub.team_seed (name, short, crest_url) values
  ('FC Base Camp',                     'BSC', '/img/teams/basecamp.jpeg'),
  ('ACS Regional Florești',            'REG', '/img/teams/regional.jpg'),
  ('ACS Studenții Cluj Napoca',        'STU', '/img/teams/studentii.jpg'),
  ('CS Luceafărul Cluj',               'LUC', '/img/teams/luceafarul.jpg'),
  ('ACS Lion Cubs',                    'LIO', '/img/teams/lion cubs.jpg'),
  ('CS U CBT',                         'UCB', '/img/teams/cbt.jpg'),
  ('CS ETC',                           'ETC', '/img/teams/etc.jpg'),
  ('AS HNH Cluj-Napoca',               'HNH', '/img/teams/hnh.jpg'),
  ('CFF Clujana',                      'CFF', '/img/teams/clujana.jpg'),
  ('Safety Group',                     'SAF', '/img/teams/safety.jpg'),
  ('Transilvania FC',                  'TRA', '/img/teams/transilvania.jpg'),
  ('UN-DOI.RO',                        'UND', '/img/teams/un-doi.jfif'),
  ('CVB Engineering',                  'CVB', '/img/teams/cvb_engineering.jpg'),
  ('Asociația Sportivă AROBS',         'ARO', '/img/teams/arobs.jpg'),
  ('ACS Stranierii 2009',              'STR', '/img/teams/stranierii.jfif'),
  ('UST Cluj',                         'UST', '/img/teams/ust.png'),
  ('Amarena',                          'AMA', '/img/teams/amarena.jpeg'),
  ('FC Eagles Cluj',                   'EAG', '/img/teams/fc_eagles.jpeg'),
  ('Asociația Club Sportiv DIVG Cluj', 'DIV', '/img/teams/gemina.jpg')
on conflict (name) do nothing;

-- ---------- Profilul jucătorilor ----------
-- Ce afișează site-ul în plus față de aplicație. Un profil e legat de un
-- jucător al echipei noastre (cea marcată isDefault) după nume, la sync:
-- „Florin Zimbru” ↔ „Zimbru Grigore Florin”. Lotul în sine vine din aplicație:
-- un profil fără jucător în aplicație nu apare pe site.
create table if not exists hub.player_profiles (
  id           bigint generated always as identity primary key,
  name         text not null unique,
  player_id    bigint unique references public.players (id) on delete set null,
  -- Folosite doar dacă aplicația nu are valoarea (shirt_number, position).
  number       integer,
  position     text check (position in ('GOALKEEPER', 'DEFENDER', 'MIDFIELDER', 'FORWARD')),
  birth_date   date,
  height_cm    integer,
  foot         text check (foot in ('Dreptul', 'Stângul', 'Ambele')),
  nationality  text,
  joined       text,
  captain      boolean not null default false,
  -- Folosită dacă jucătorul nu are avatar în aplicație.
  photo_url    text,
  -- Ascuns de pe site, fără să fie șters din aplicație.
  hidden       boolean not null default false
);

insert into hub.player_profiles
  (name, number, position, birth_date, height_cm, foot, nationality, joined, captain, photo_url)
values
  ('Sleam Sebastian', 33, 'GOALKEEPER', '2001-10-18', 180, 'Dreptul', 'România', '2026', false, '/img/players/seby_sleam.jpeg'),
  ('Rusu Mihai', 1, 'GOALKEEPER', '1998-10-16', 180, 'Dreptul', 'România', '2026', false, '/img/players/mihai_rusu.JPG'),
  ('Bogdan Tiut', 17, 'DEFENDER', '1984-11-17', 178, 'Dreptul', 'România', '2017', true, '/img/players/bogdan_tiut.jpeg'),
  ('Rares Muresan', 2, 'DEFENDER', '1984-05-04', 172, 'Dreptul', 'România', '2023', false, '/img/players/mury.jpg'),
  ('Florin Zimbru', 14, 'DEFENDER', '2002-04-14', 183, 'Stângul', 'România', '2026', false, '/img/players/florin_zimbru.jpeg'),
  ('Paul Petrean', 10, 'MIDFIELDER', '1988-04-20', 171, 'Ambele', 'România', '2017', false, '/img/players/paul_petrean.jpeg'),
  ('Robert Sim', 22, 'MIDFIELDER', '2003-04-22', 180, 'Dreptul', 'România', '2024', false, '/img/players/robert_sim.jpeg'),
  ('Vlad Rusu', 78, 'MIDFIELDER', '2000-05-27', 181, 'Dreptul', 'România', '2022', false, '/img/players/vladut_rusu.jpeg'),
  ('Luca Cenan', 18, 'MIDFIELDER', '2008-08-18', 180, 'Dreptul', 'România', '2026', false, null),
  ('Radu Pop', 25, 'MIDFIELDER', '2003-05-21', 177, 'Dreptul', 'România', '2026', false, '/img/players/radu_pop.JPG'),
  ('Norbert Birtalan', 27, 'MIDFIELDER', '1995-06-23', 174, 'Dreptul', 'România', '2026', false, '/img/players/norby_birtalan.jpeg'),
  ('Ovidiu Deac', 81, 'MIDFIELDER', '1999-10-19', 180, 'Dreptul', 'România', '2026', false, '/img/players/ovidiu_deac.jpeg'),
  ('Stefan Pop Coman', 13, 'MIDFIELDER', '1991-08-03', 178, 'Stângul', 'România', '2024', false, '/img/players/stefan_coman.jpeg'),
  ('Raul Hosu', 9, 'FORWARD', '2001-06-27', 185, 'Dreptul', 'România', '2025', false, '/img/players/raul_hosu.png'),
  ('Tony Tamas', 19, 'FORWARD', '2003-10-04', 176, 'Stângul', 'România', '2024', false, '/img/players/tony_tamas.jpeg'),
  ('Raul Pop', 16, 'FORWARD', '1991-04-20', 179, 'Dreptul', 'România', '2026', false, '/img/players/raul_pop.jpeg'),
  ('Claudiu Veres', 7, 'FORWARD', '2000-06-17', 177, 'Dreptul', 'România', '2025', false, null),
  ('Cristian Steopei', 20, 'FORWARD', '2004-09-20', 173, 'Stângul', 'România', '2025', false, '/img/players/cristi_steopei.png'),
  ('Paul Gliga', 88, 'FORWARD', '2005-10-08', 182, 'Dreptul', 'România', '2026', false, '/img/players/paul_gliga.JPG')
on conflict (name) do nothing;

-- ---------- AJM Cluj ----------
-- Fără sursă externă: meciurile se introduc în aplicație, în liga de mai jos.
-- Primele două etape, cele care erau în codul site-ului, se importă o dată cu
-- `npm run import -- --competition ajm-2026-2027 --file data/import/ajm-2026-2027.json`
-- (sau din GitHub: Actions → import).
insert into hub.competitions
  (id, site_code, name, season, source, source_config, league_name, tournament_name)
values (
  'ajm-2026-2027',
  'ajm',
  'AJM Cluj',
  '2026-2027',
  null,
  '{}'::jsonb,
  'AJM CLUJ 2026-2027',
  'CAMPIONATUL JUDEȚEAN DE MINIFOTBAL CLUJ'
)
on conflict (id) do nothing;

revoke all on all tables in schema hub from public;

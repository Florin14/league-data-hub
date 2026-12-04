import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseKickoff, parseLeaguePage, parseStandingsPage } from '../src/sources/ats/parse.js';
import { compareStandings, computeStandings } from '../src/standings.js';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', 'ats', name), 'utf8');
const BASE = 'https://www.alltimesport.ro';

const league = parseLeaguePage(fixture('leagues-29.html'), BASE);
const byId = (id: string) => {
  const match = league.matches.find((m) => m.externalId === id);
  assert.ok(match, `meciul ${id} lipsește`);
  return match;
};

test('citește toate etapele Diviziei A', () => {
  assert.equal(league.matches.length, 77); // 11 etape × 7 meciuri
  const rounds = new Set(league.matches.map((m) => m.roundNumber));
  assert.deepEqual([...rounds].sort((a, b) => a! - b!), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(new Set(league.matches.map((m) => m.externalId)).size, 77);
});

test('un meci jucat, cu ora PM convertită în ora României (vară)', () => {
  const m = byId('3');
  assert.equal(m.round, 'Etapa 1');
  assert.equal(m.home.name, 'FC BASE CAMP');
  assert.equal(m.home.externalId, '96');
  assert.equal(m.away.externalId, '136');
  assert.equal(m.homeScore, 4);
  assert.equal(m.awayScore, 9);
  assert.equal(m.kickoff, '2026-09-23T20:00:00+03:00');
  assert.equal(m.venue, 'Lic. Eugen Pora');
  assert.equal(m.postponed, false);
  assert.equal(m.sourceUrl, `${BASE}/details.php?match=3`);
});

test('neprezentare: scorul rămâne, locul nu', () => {
  const m = byId('93');
  assert.equal(m.forfeit, true);
  assert.equal(m.venue, null);
  assert.equal(m.homeScore, 3);
  assert.equal(m.awayScore, 0);
});

test('AMANAT și 01.01.1970: amânat, fără dată și fără loc', () => {
  const m = byId('145');
  assert.equal(m.postponed, true);
  assert.equal(m.kickoff, null);
  assert.equal(m.venue, null);
  assert.equal(m.homeScore, null);
});

test('01.01.1970 cu loc trecut: tot amânat, locul se păstrează', () => {
  const m = byId('149');
  assert.equal(m.postponed, true);
  assert.equal(m.kickoff, null);
  assert.equal(m.venue, 'Lic. Energetic');
});

test('meci viitor programat, în ora de iarnă', () => {
  const m = byId('164');
  assert.equal(m.homeScore, null);
  assert.equal(m.postponed, false);
  assert.equal(m.kickoff, '2026-12-08T20:00:00+02:00');
});

test('parseKickoff: AM/PM, 12, schimbarea orei, date greșite', () => {
  assert.equal(parseKickoff('Lu 26.10.2026 , 12:30 PM').kickoff, '2026-10-26T12:30:00+02:00');
  assert.equal(parseKickoff('Sa 24.10.2026 , 12:15 AM').kickoff, '2026-10-24T00:15:00+03:00');
  assert.equal(parseKickoff('Du 29.03.2026 , 09:00 PM').kickoff, '2026-03-29T21:00:00+03:00');
  assert.equal(parseKickoff('Jo 01.01.1970 , ').unscheduled, true);
  assert.ok(parseKickoff('Vi 31.02.2026 , 09:00 PM').problem);
  assert.ok(parseKickoff('25.10.2.26').problem);
});

test('clasamentul Diviziei A, separat de celelalte divizii de pe pagină', () => {
  const { rows, warnings } = parseStandingsPage(fixture('clasament-1.html'), 29);
  assert.ok(rows);
  assert.equal(rows.length, 14);
  assert.deepEqual(warnings, []);
  const first = rows[0]!;
  assert.equal(first.position, 1);
  assert.equal(first.team.name, 'ACS LION CUBS');
  assert.equal(first.points, 27);
  assert.equal(first.played, 9);
  assert.equal(first.goalsFor, 84);
  assert.equal(first.goalsAgainst, 16);
  const ids = new Set(league.matches.flatMap((m) => [m.home.externalId, m.away.externalId]));
  for (const row of rows) assert.ok(ids.has(row.team.externalId), `${row.team.name} nu e în program`);
});

test('clasamentul calculat din meciuri se potrivește cu cel oficial', () => {
  const { rows } = parseStandingsPage(fixture('clasament-1.html'), 29);
  const computed = computeStandings(league.matches);
  assert.equal(computed.length, 14);
  assert.deepEqual(compareStandings(rows!, computed), []);
});

test('o divizie care nu există pe pagină dă null, nu aruncă', () => {
  const { rows, warnings } = parseStandingsPage(fixture('clasament-1.html'), 999);
  assert.equal(rows, null);
  assert.equal(warnings.length, 1);
});

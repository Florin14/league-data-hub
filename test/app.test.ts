import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORFEIT_TIMESTAMP, pickExisting, teamKey, toAppMatch, type AppMatch } from '../src/app/mapping.js';
import { isoToLocal } from '../src/lib/time.js';
import type { SourceMatch } from '../src/types.js';

const source = (over: Partial<SourceMatch> = {}): SourceMatch => ({
  externalId: '3',
  round: 'Etapa 1',
  roundNumber: 1,
  kickoff: '2026-09-23T20:00:00+03:00',
  postponed: false,
  forfeit: false,
  venue: 'Baza Sportivă Gheorgheni',
  home: { externalId: '96', name: 'FC BASE CAMP' },
  away: { externalId: '136', name: 'ACS HNH CLUJ' },
  homeScore: 3,
  awayScore: 1,
  sourceUrl: null,
  raw: {},
  ...over,
});
const teams = { home: '1', away: '2' };

test('ora din sursă devine ora locală fără fus, ca în aplicație', () => {
  assert.equal(isoToLocal('2026-09-23T20:00:00+03:00'), '2026-09-23 20:00:00');
  assert.equal(isoToLocal('2026-12-08T20:00:00+02:00'), '2026-12-08 20:00:00');
  assert.equal(isoToLocal('2026-12-08T18:00:00Z'), '2026-12-08 20:00:00');
});

test('numele echipelor se potrivesc fără prefixe, orașe și ani', () => {
  assert.equal(teamKey('ACS STRANIERII 2009'), teamKey('Stranierii CJ'));
  assert.equal(teamKey('ACS HNH CLUJ'), teamKey('AS HNH Cluj-Napoca'));
  assert.equal(teamKey('ACS LION CUBS'), teamKey('Lion Cubs Cluj-Napoca'));
  assert.equal(teamKey('CS LUCEAFARUL CLUJ'), teamKey('CS Luceafărul Cluj'));
  assert.equal(teamKey('UN-DOI.RO'), 'UN DOI RO');
  assert.notEqual(teamKey('FC EAGLES CLUJ'), teamKey('Transilvania FC'));
  // Un nume făcut doar din cuvinte „de umplutură” rămâne întreg.
  assert.equal(teamKey('FC CLUJ'), 'FC CLUJ');
});

test('meci jucat: scor, FINISHED, ora și locația din sursă', () => {
  assert.deepEqual(toAppMatch(source(), teams, null), {
    team1Id: '1',
    team2Id: '2',
    round: 1,
    timestamp: '2026-09-23 20:00:00',
    location: 'Baza Sportivă Gheorgheni',
    score1: 3,
    score2: 1,
    state: 'FINISHED',
  });
});

test('meci fără scor în sursă: scorul și starea din aplicație rămân', () => {
  const existing: AppMatch = {
    team1Id: '1', team2Id: '2', round: 1, timestamp: '2026-09-23 20:00:00',
    location: null, score1: 1, score2: 0, state: 'ONGOING',
  };
  const target = toAppMatch(source({ homeScore: null, awayScore: null, venue: null }), teams, existing)!;
  assert.equal(target.state, 'ONGOING');
  assert.equal(target.score1, 1);
  assert.equal(target.location, null);
});

test('neprezentare: data 2000-01-01, fără locație, cu scorul de la masa verde', () => {
  const target = toAppMatch(source({ forfeit: true, venue: null, homeScore: 0, awayScore: 3 }), teams, null)!;
  assert.equal(target.timestamp, FORFEIT_TIMESTAMP);
  assert.equal(target.location, null);
  assert.equal(target.state, 'FINISHED');
});

test('amânat fără dată: nou nu se creează, existent își păstrează data', () => {
  const postponed = source({ postponed: true, kickoff: null, homeScore: null, awayScore: null });
  assert.equal(toAppMatch(postponed, teams, null), null);
  const existing: AppMatch = {
    team1Id: '1', team2Id: '2', round: 1, timestamp: '2026-10-01 20:00:00',
    location: 'X', score1: null, score2: null, state: 'SCHEDULED',
  };
  assert.equal(toAppMatch(postponed, teams, existing)!.timestamp, '2026-10-01 20:00:00');
});

test('meciul existent din aplicație: aceleași echipe, aceeași etapă; returul nu', () => {
  const base = { location: null, score1: null, score2: null, state: 'SCHEDULED' as const };
  const tur = { ...base, id: 'a', team1Id: '1', team2Id: '2', round: 1, timestamp: '2026-09-23 20:00:00' };
  const retur = { ...base, id: 'b', team1Id: '1', team2Id: '2', round: 8, timestamp: '2026-11-20 20:00:00' };
  const fara = { ...base, id: 'c', team1Id: '1', team2Id: '2', round: null, timestamp: '2026-09-24 20:00:00' };
  const invers = { ...base, id: 'd', team1Id: '2', team2Id: '1', round: 1, timestamp: '2026-09-23 20:00:00' };

  assert.equal(pickExisting([retur, tur, invers], teams, 1, '2026-09-23 20:00:00')?.id, 'a');
  assert.equal(pickExisting([retur, invers], teams, 1, '2026-09-23 20:00:00'), null);
  assert.equal(pickExisting([retur, fara], teams, 1, '2026-09-23 20:00:00')?.id, 'c');
});

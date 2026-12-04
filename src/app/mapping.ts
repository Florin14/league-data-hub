/**
 * Traducerea din forma comună a surselor în convențiile aplicației
 * football_tracking. Funcții pure, testate în test/app.test.ts.
 */
import { fold } from '../lib/text.js';
import { isoToLocal } from '../lib/time.js';
import type { SourceMatch } from '../types.js';

/** Data cu care frontend-ul aplicației recunoaște o neprezentare (isForfeitDate). */
export const FORFEIT_TIMESTAMP = '2000-01-01 00:00:00';

export type MatchState = 'SCHEDULED' | 'ONGOING' | 'FINISHED';

/** Un rând din public.matches, cu câmpurile pe care le atinge hub-ul. */
export type AppMatch = {
  team1Id: string;
  team2Id: string;
  round: number | null;
  /** Ora locală fără fus orar: 'YYYY-MM-DD HH:MM:SS'. */
  timestamp: string;
  location: string | null;
  score1: number | null;
  score2: number | null;
  state: MatchState;
};

/** Cuvinte care nu deosebesc o echipă de alta: forme juridice și orașul ligii. */
const NOISE = new Set([
  'ACS', 'AS', 'CS', 'FC', 'CSM', 'SC', 'SRL', 'ASOC', 'ASOCIATIA', 'CLUB', 'CLUBUL',
  'SPORTIV', 'SPORTIVA', 'ACADEMIA', 'CLUJ', 'NAPOCA', 'CJ',
]);

/**
 * Cheia după care se potrivesc numele echipelor între sursă și aplicație:
 * „ACS STRANIERII 2009” și „Stranierii CJ” → 'STRANIERII',
 * „AS HNH Cluj-Napoca” și „ACS HNH CLUJ” → 'HNH'.
 */
export function teamKey(name: string): string {
  const words = fold(name).split(/[^A-Z0-9]+/).filter(Boolean);
  const meaningful = words.filter((w) => !NOISE.has(w) && !/^\d+$/.test(w));
  return (meaningful.length ? meaningful : words).join(' ');
}

/**
 * Cum ar trebui să arate meciul în aplicație, pornind de la cel existent
 * (sau de la nimic, pentru un meci nou). Întoarce null dacă meciul nu poate fi
 * creat încă: amânat, fără dată nouă.
 *
 * Reguli:
 * - Scorul și starea vin din sursă doar când sursa are scor. Fără scor,
 *   rămân cum le-a lăsat aplicația (ex. un meci urmărit live, ONGOING).
 * - Neprezentare: data 2000-01-01 și fără locație, ca în aplicație.
 * - Amânat sau fără dată: data rămâne cea existentă.
 * - Locația se schimbă doar când sursa are una.
 */
export function toAppMatch(
  match: SourceMatch,
  teams: { home: string; away: string },
  existing: AppMatch | null,
): AppMatch | null {
  const hasScore = match.homeScore !== null && match.awayScore !== null;

  let timestamp: string | null;
  if (match.forfeit) timestamp = FORFEIT_TIMESTAMP;
  else if (match.kickoff && !match.postponed) timestamp = isoToLocal(match.kickoff);
  else timestamp = existing?.timestamp ?? null;
  if (timestamp === null) return null;

  return {
    team1Id: teams.home,
    team2Id: teams.away,
    round: match.roundNumber ?? existing?.round ?? null,
    timestamp,
    location: match.forfeit ? null : (match.venue ?? existing?.location ?? null),
    score1: hasScore ? match.homeScore : (existing?.score1 ?? null),
    score2: hasScore ? match.awayScore : (existing?.score2 ?? null),
    state: hasScore ? 'FINISHED' : (existing?.state ?? 'SCHEDULED'),
  };
}

export const sameAppMatch = (a: AppMatch, b: AppMatch): boolean =>
  a.team1Id === b.team1Id &&
  a.team2Id === b.team2Id &&
  a.round === b.round &&
  a.timestamp === b.timestamp &&
  a.location === b.location &&
  a.score1 === b.score1 &&
  a.score2 === b.score2 &&
  a.state === b.state;

/**
 * Dintre meciurile aplicației încă nelegate de sursă, cel care e același cu
 * meciul din sursă: aceleași echipe (gazdă, oaspete), aceeași etapă (sau
 * etapă necompletată în aplicație), apoi cel mai apropiat ca dată. Un meci cu
 * altă etapă e alt meci (ex. returul), deci nu se ia în calcul.
 */
export function pickExisting<T extends AppMatch>(
  candidates: T[],
  teams: { home: string; away: string },
  round: number | null,
  timestamp: string | null,
): T | null {
  const same = candidates.filter(
    (c) =>
      c.team1Id === teams.home &&
      c.team2Id === teams.away &&
      (round === null || c.round === null || c.round === round),
  );
  if (!same.length) return null;
  const byRound = round === null ? [] : same.filter((c) => c.round === round);
  const pool = byRound.length ? byRound : same;
  if (!timestamp || pool.length === 1) return pool[0]!;
  const distance = (c: T) => Math.abs(Date.parse(c.timestamp.replace(' ', 'T')) - Date.parse(timestamp.replace(' ', 'T')));
  return [...pool].sort((a, b) => distance(a) - distance(b))[0]!;
}

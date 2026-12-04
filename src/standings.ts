import type { SourceMatch, SourceStandingRow, SourceTeam } from './types.js';

/**
 * Clasament calculat din meciuri (3 / 1 / 0 puncte). Folosit când sursa nu
 * publică unul și ca verificare a celui oficial.
 */
export function computeStandings(matches: SourceMatch[]): SourceStandingRow[] {
  const table = new Map<string, SourceStandingRow>();
  const rowFor = (team: SourceTeam) => {
    let row = table.get(team.externalId);
    if (!row) {
      row = {
        phase: 'regular', position: 0, team, played: 0, won: 0, drawn: 0, lost: 0,
        goalsFor: 0, goalsAgainst: 0, points: 0,
      };
      table.set(team.externalId, row);
    }
    return row;
  };

  for (const m of matches) {
    const home = rowFor(m.home);
    const away = rowFor(m.away);
    if (m.homeScore === null || m.awayScore === null) continue;

    home.played++;
    away.played++;
    home.goalsFor += m.homeScore;
    home.goalsAgainst += m.awayScore;
    away.goalsFor += m.awayScore;
    away.goalsAgainst += m.homeScore;
    if (m.homeScore > m.awayScore) {
      home.won++; away.lost++; home.points += 3;
    } else if (m.homeScore < m.awayScore) {
      away.won++; home.lost++; away.points += 3;
    } else {
      home.drawn++; away.drawn++; home.points++; away.points++;
    }
  }

  return [...table.values()]
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) ||
        b.goalsFor - a.goalsFor ||
        a.team.name.localeCompare(b.team.name),
    )
    .map((row, i) => ({ ...row, position: i + 1 }));
}

/** Diferențe între clasamentul oficial și cel calculat (penalizări, meciuri lipsă). */
export function compareStandings(official: SourceStandingRow[], computed: SourceStandingRow[]): string[] {
  const byTeam = new Map(computed.map((r) => [r.team.externalId, r]));
  const notes: string[] = [];
  for (const row of official) {
    const mine = byTeam.get(row.team.externalId);
    if (!mine) {
      notes.push(`clasament: ${row.team.name} nu are meciuri în program`);
      continue;
    }
    if (mine.points !== row.points || mine.played !== row.played) {
      notes.push(
        `clasament: ${row.team.name} oficial ${row.points}p/${row.played}m, ` +
          `din meciuri ${mine.points}p/${mine.played}m (penalizare sau meci lipsă?)`,
      );
    }
  }
  return notes;
}

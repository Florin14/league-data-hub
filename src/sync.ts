import type { TransactionSql } from 'postgres';
import type { Sql } from './db.js';
import { displayName, shortName } from './lib/text.js';
import { adapterFor } from './sources/index.js';
import { compareStandings, computeStandings } from './standings.js';
import type { Competition, Http, SourceSnapshot, SourceTeam } from './types.js';

export type SyncResult = {
  competitionId: string;
  snapshot: SourceSnapshot;
  matchesChanged: number | null;
  standingsRows: number;
  warnings: string[];
};

/** Citește sursa și verifică datele, fără să atingă baza. */
export async function collect(competition: Competition, http: Http): Promise<SourceSnapshot> {
  const snapshot = await adapterFor(competition.source).fetch(competition, http);
  const warnings = [...snapshot.warnings];
  if (snapshot.standings) {
    warnings.push(...compareStandings(snapshot.standings, computeStandings(snapshot.matches)));
  }
  return { ...snapshot, warnings };
}

/** Leagă echipele din sursă de hub.teams, creând echipele noi. Întoarce externalId → team_id. */
async function resolveTeams(
  tx: TransactionSql,
  source: string,
  teams: SourceTeam[],
  warnings: string[],
): Promise<Map<string, string>> {
  const unique = new Map(teams.map((t) => [t.externalId, t]));
  const ids = [...unique.keys()];
  const known = await tx<{ external_id: string; team_id: string }[]>`
    select external_id, team_id from hub.team_aliases
    where source = ${source} and external_id in ${tx(ids)}
  `;
  const map = new Map(known.map((r) => [r.external_id, String(r.team_id)]));

  for (const team of unique.values()) {
    if (map.has(team.externalId)) continue;
    const name = displayName(team.name);
    // Dacă există deja o echipă cu același nume (din altă sursă), o refolosim.
    const [row] = await tx<{ id: string; created: boolean }[]>`
      insert into hub.teams (name, short, needs_review)
      values (${name}, ${shortName(team.name)}, true)
      on conflict (name) do update set name = excluded.name
      returning id, (xmax = 0) as created
    `;
    if (!row) throw new Error(`nu am putut crea echipa ${name}`);
    map.set(team.externalId, String(row.id));
    warnings.push(
      row.created
        ? `echipă nouă creată: „${name}” (${source} id ${team.externalId}); verifică numele și abrevierea în hub.teams`
        : `echipă legată după nume: „${name}” (${source} id ${team.externalId})`,
    );
  }

  const aliases = [...unique.values()].map((t) => ({
    source,
    external_id: t.externalId,
    team_id: map.get(t.externalId)!,
    source_name: t.name,
  }));
  await tx`
    insert into hub.team_aliases ${tx(aliases)}
    on conflict (source, external_id) do update set source_name = excluded.source_name
  `;
  return map;
}

/** Scrie un snapshot în bază, într-o singură tranzacție. */
export async function write(
  sql: Sql,
  competition: Competition,
  snapshot: SourceSnapshot,
): Promise<{ matchesChanged: number; standingsRows: number; warnings: string[] }> {
  const warnings: string[] = [];
  const source = competition.source;

  return sql.begin(async (tx) => {
    const teams = [
      ...snapshot.matches.flatMap((m) => [m.home, m.away]),
      ...(snapshot.standings ?? []).map((r) => r.team),
    ];
    const teamId = await resolveTeams(tx, source, teams, warnings);

    const rows = snapshot.matches.map((m) => ({
      competition_id: competition.id,
      source,
      external_id: m.externalId,
      round: m.round,
      round_number: m.roundNumber,
      kickoff: m.kickoff,
      postponed: m.postponed,
      forfeit: m.forfeit,
      venue: m.venue,
      home_team_id: teamId.get(m.home.externalId)!,
      away_team_id: teamId.get(m.away.externalId)!,
      home_score: m.homeScore,
      away_score: m.awayScore,
      source_url: m.sourceUrl,
      raw: tx.json(m.raw as Parameters<typeof tx.json>[0]),
    }));

    // `report` lipsește intenționat din update: e scris de mână.
    const upserted = await tx<{ changed: boolean }[]>`
      insert into hub.matches ${tx(rows)}
      on conflict (source, external_id) do update set
        competition_id = excluded.competition_id,
        round          = excluded.round,
        round_number   = excluded.round_number,
        kickoff        = excluded.kickoff,
        postponed      = excluded.postponed,
        forfeit        = excluded.forfeit,
        venue          = excluded.venue,
        home_team_id   = excluded.home_team_id,
        away_team_id   = excluded.away_team_id,
        home_score     = excluded.home_score,
        away_score     = excluded.away_score,
        source_url     = excluded.source_url,
        raw            = excluded.raw
      returning updated_at = now() as changed
    `;
    const matchesChanged = upserted.filter((r) => r.changed).length;

    let standingsRows = 0;
    if (snapshot.standings?.length) {
      const phases = [...new Set(snapshot.standings.map((r) => r.phase))];
      await tx`
        delete from hub.standings
        where competition_id = ${competition.id} and phase in ${tx(phases)}
      `;
      const standingRows = snapshot.standings.map((r) => ({
        competition_id: competition.id,
        phase: r.phase,
        position: r.position,
        team_id: teamId.get(r.team.externalId)!,
        played: r.played,
        won: r.won,
        drawn: r.drawn,
        lost: r.lost,
        goals_for: r.goalsFor,
        goals_against: r.goalsAgainst,
        points: r.points,
      }));
      await tx`insert into hub.standings ${tx(standingRows)}`;
      standingsRows = standingRows.length;
    }

    await tx`update hub.competitions set last_synced_at = now() where id = ${competition.id}`;
    return { matchesChanged, standingsRows, warnings };
  });
}

/** Sync complet al unei competiții, cu jurnal în hub.sync_runs. */
export async function syncCompetition(sql: Sql, competition: Competition, http: Http): Promise<SyncResult> {
  const [run] = await sql<{ id: string }[]>`
    insert into hub.sync_runs (competition_id) values (${competition.id}) returning id
  `;
  try {
    const snapshot = await collect(competition, http);
    const written = await write(sql, competition, snapshot);
    const warnings = [...snapshot.warnings, ...written.warnings];
    await sql`
      update hub.sync_runs set
        finished_at = now(), status = 'ok',
        matches_seen = ${snapshot.matches.length},
        matches_changed = ${written.matchesChanged},
        standings_rows = ${written.standingsRows},
        warnings = ${sql.json(warnings)}
      where id = ${run!.id}
    `;
    return {
      competitionId: competition.id,
      snapshot,
      matchesChanged: written.matchesChanged,
      standingsRows: written.standingsRows,
      warnings,
    };
  } catch (error) {
    await sql`
      update hub.sync_runs set finished_at = now(), status = 'error', error = ${String(error)}
      where id = ${run!.id}
    `;
    throw error;
  }
}

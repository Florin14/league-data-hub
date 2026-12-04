/**
 * Scrierea în baza aplicației football_tracking. Totul pentru o competiție se
 * face într-o singură tranzacție: dacă ceva e neclar (o echipă care se
 * potrivește cu două din aplicație), nu se scrie nimic.
 *
 * Ce atinge în aplicație:
 * - public.tournaments / public.leagues: doar dacă liga nu există încă;
 * - public.teams: doar echipele care nu există încă;
 * - public.league_teams și public.ranking: rândurile lipsă, apoi clasamentul
 *   recalculat cu formula aplicației (ranking_service.py);
 * - public.matches: meciurile noi și cele schimbate în sursă. youtube_url,
 *   golurile, cartonașele și prezențele nu sunt atinse niciodată.
 */
import type { TransactionSql } from 'postgres';
import { pickExisting, sameAppMatch, teamKey, toAppMatch, type AppMatch, type MatchState } from './app/mapping.js';
import type { Sql } from './db.js';
import { displayName, shortName } from './lib/text.js';
import { adapterFor } from './sources/index.js';
import { compareStandings, computeStandings } from './standings.js';
import type { Competition, Http, SourceSnapshot, SourceTeam } from './types.js';

export type WriteResult = {
  leagueId: string;
  matchesCreated: number;
  matchesUpdated: number;
  matchesLinked: number;
  standingsRows: number;
  /** Ce s-a întâmplat cu liga și echipele: găsite, legate, create. */
  log: string[];
  warnings: string[];
};

export type SyncResult = WriteResult & {
  competitionId: string;
  snapshot: SourceSnapshot;
};

/** Citește sursa și verifică datele, fără să atingă baza. */
export async function collect(competition: Competition, http: Http): Promise<SourceSnapshot> {
  if (!competition.source) throw new Error(`competiția ${competition.id} nu are sursă de citit`);
  const snapshot = await adapterFor(competition.source).fetch(competition, http);
  const warnings = [...snapshot.warnings];
  if (snapshot.standings) {
    warnings.push(...compareStandings(snapshot.standings, computeStandings(snapshot.matches)));
  }
  return { ...snapshot, warnings };
}

// ---------- Liga ----------

async function resolveLeague(tx: TransactionSql, competition: Competition, log: string[]): Promise<string> {
  if (competition.leagueId) {
    const [league] = await tx<{ id: string }[]>`select id from public.leagues where id = ${competition.leagueId}`;
    if (!league) throw new Error(`liga ${competition.leagueId} din hub.competitions nu mai există în aplicație`);
    return league.id;
  }

  let [tournament] = await tx<{ id: string }[]>`
    select id from public.tournaments where lower(name) = lower(${competition.tournamentName}) order by id limit 1
  `;
  if (!tournament) {
    [tournament] = await tx<{ id: string }[]>`
      insert into public.tournaments (name, is_default) values (${competition.tournamentName}, false) returning id
    `;
    log.push(`turneu nou în aplicație: „${competition.tournamentName}” (id ${tournament!.id})`);
  }

  let [league] = await tx<{ id: string }[]>`
    select id from public.leagues
    where lower(name) = lower(${competition.leagueName}) and tournament_id = ${tournament!.id}
    order by id limit 1
  `;
  if (league) {
    log.push(`liga „${competition.leagueName}” găsită în aplicație (id ${league.id})`);
  } else {
    [league] = await tx<{ id: string }[]>`
      insert into public.leagues (name, season, tournament_id, is_default, relevance_order)
      values (
        ${competition.leagueName}, ${competition.season}, ${tournament!.id}, false,
        (select coalesce(max(relevance_order), 0) + 1 from public.leagues)
      )
      returning id
    `;
    log.push(`ligă nouă în aplicație: „${competition.leagueName}” (id ${league!.id})`);
  }
  await tx`update hub.competitions set league_id = ${league!.id} where id = ${competition.id}`;
  return league!.id;
}

// ---------- Echipele ----------

type Hint = { external_id: string; name: string | null; short: string | null; is_default: boolean };

/** Leagă echipele din sursă de public.teams. Întoarce externalId → teams.id. */
async function resolveTeams(
  tx: TransactionSql,
  source: string,
  leagueId: string,
  sourceTeams: SourceTeam[],
  log: string[],
): Promise<Map<string, string>> {
  const unique = new Map(sourceTeams.map((t) => [t.externalId, t]));
  const ids = [...unique.keys()];

  const links = await tx<{ external_id: string; team_id: string; source_name: string | null }[]>`
    select external_id, team_id, source_name from hub.team_links
    where source = ${source} and external_id in ${tx(ids)}
  `;
  const map = new Map(links.map((r) => [r.external_id, r.team_id]));

  const hints = new Map(
    (
      await tx<Hint[]>`
        select external_id, name, short, is_default from hub.team_hints
        where source = ${source} and external_id in ${tx(ids)}
      `
    ).map((h) => [h.external_id, h]),
  );

  const missing = [...unique.values()].filter((t) => !map.has(t.externalId));
  if (missing.length) {
    const appTeams = await tx<{ id: string; name: string; is_default: boolean | null; in_league: boolean }[]>`
      select t.id, t.name, t."isDefault" as is_default,
             exists (select 1 from public.league_teams lt where lt.team_id = t.id and lt.league_id = ${leagueId}) as in_league
      from public.teams t
    `;
    const taken = new Set(map.values());
    const newLinks: { source: string; external_id: string; team_id: string; source_name: string; linked_by: string }[] = [];

    for (const team of missing) {
      const hint = hints.get(team.externalId);
      let teamId: string | null = null;
      let linkedBy = 'name';

      if (hint?.is_default || team.isOurs) {
        const defaults = appTeams.filter((t) => t.is_default);
        if (defaults.length === 1) {
          teamId = defaults[0]!.id;
          linkedBy = 'default';
        }
      }

      if (!teamId) {
        const keys = new Set([teamKey(team.name), ...(hint?.name ? [teamKey(hint.name)] : [])]);
        let found = appTeams.filter((t) => keys.has(teamKey(t.name)) && !taken.has(t.id));
        if (found.length > 1) {
          const inLeague = found.filter((t) => t.in_league);
          if (inLeague.length) found = inLeague;
        }
        if (found.length > 1) {
          throw new Error(
            `echipa „${team.name}” (${source} id ${team.externalId}) se potrivește cu mai multe echipe din aplicație: ` +
              found.map((t) => `„${t.name}” (id ${t.id})`).join(', ') +
              `. Leag-o de mână: insert into hub.team_links (source, external_id, team_id, linked_by) ` +
              `values ('${source}', '${team.externalId}', <id>, 'manual');`,
          );
        }
        teamId = found[0]?.id ?? null;
      }

      if (teamId) {
        const name = appTeams.find((t) => t.id === teamId)!.name;
        const how = linkedBy === 'default' ? 'echipa marcată isDefault' : 'după nume';
        log.push(`echipă legată (${how}): „${team.name}” → „${name}” (id ${teamId})`);
      } else {
        const name = hint?.name ?? displayName(team.name);
        const [created] = await tx<{ id: string }[]>`
          insert into public.teams (name, "isDefault") values (${name}, false)
          on conflict (name) do update set name = excluded.name
          returning id
        `;
        teamId = created!.id;
        linkedBy = 'created';
        log.push(`echipă nouă în aplicație: „${name}” (id ${teamId}), din „${team.name}”`);
      }

      taken.add(teamId);
      map.set(team.externalId, teamId);
      newLinks.push({ source, external_id: team.externalId, team_id: teamId, source_name: team.name, linked_by: linkedBy });
    }

    await tx`insert into hub.team_links ${tx(newLinks)}`;
  }

  // Numele din sursă se poate schimba; îl ținem la zi pentru depanare.
  for (const link of links) {
    const name = unique.get(link.external_id)?.name;
    if (name && name !== link.source_name) {
      await tx`
        update hub.team_links set source_name = ${name}
        where source = ${source} and external_id = ${link.external_id}
      `;
    }
  }

  // Abrevierea pentru site și apartenența la ligă.
  const meta = [...unique.values()].map((t) => ({
    team_id: map.get(t.externalId)!,
    short: hints.get(t.externalId)?.short ?? shortName(t.name),
  }));
  await tx`insert into hub.team_meta ${tx(meta, 'team_id', 'short')} on conflict (team_id) do nothing`;

  const teamIds = [...new Set(map.values())];
  await tx`
    insert into public.league_teams (league_id, team_id)
    select ${leagueId}, unnest(${teamIds}::bigint[])
    on conflict (league_id, team_id) do nothing
  `;
  return map;
}

// ---------- Afișarea echipelor ----------

/**
 * Abrevierea și sigla implicită (hub.team_seed, după nume) pentru echipele
 * ligii care nu au încă una în hub.team_meta. Ce e deja completat nu se
 * suprascrie.
 */
async function applyTeamDisplay(tx: TransactionSql, leagueId: string, log: string[]) {
  const seeds = new Map(
    (await tx<{ name: string; short: string; crest_url: string | null }[]>`
      select name, short, crest_url from hub.team_seed
    `).map((s) => [teamKey(s.name), s]),
  );
  const teams = await tx<{ id: string; name: string; short: string | null; crest_url: string | null }[]>`
    select t.id, t.name, tm.short, tm.crest_url
    from public.league_teams lt
    join public.teams t on t.id = lt.team_id
    left join hub.team_meta tm on tm.team_id = t.id
    where lt.league_id = ${leagueId}
  `;
  for (const team of teams) {
    const seed = seeds.get(teamKey(team.name));
    if (team.short === null) {
      await tx`
        insert into hub.team_meta (team_id, short, crest_url)
        values (${team.id}, ${seed?.short ?? shortName(team.name)}, ${seed?.crest_url ?? null})
        on conflict (team_id) do nothing
      `;
    } else if (team.crest_url === null && seed?.crest_url) {
      await tx`update hub.team_meta set crest_url = ${seed.crest_url} where team_id = ${team.id}`;
    } else {
      continue;
    }
    if (seed) log.push(`afișare: „${team.name}” → ${seed.short}${seed.crest_url ? `, ${seed.crest_url}` : ''}`);
  }
}

// ---------- Clasamentul aplicației ----------

/**
 * Aceeași formulă ca aplicația (ranking_service.py): un meci contează dacă e
 * FINISHED sau are scor; scorul lipsă e 0; 3 puncte victoria, 1 egalul.
 */
async function recalculateRanking(tx: TransactionSql, leagueId: string) {
  await tx`
    insert into public.ranking
      (team_id, "leagueId", games_played, games_won, games_lost, games_tied, goals_scored, goals_conceded, points)
    select lt.team_id, lt.league_id, 0, 0, 0, 0, 0, 0, 0
    from public.league_teams lt
    where lt.league_id = ${leagueId}
      and not exists (
        select 1 from public.ranking r where r.team_id = lt.team_id and r."leagueId" = lt.league_id
      )
  `;
  await tx`
    with completed as (
      select * from public.matches
      where league_id = ${leagueId}
        and (state = 'FINISHED' or (state = 'SCHEDULED' and score_team1 is not null and score_team2 is not null))
    ),
    done as (
      select team1_id as team, coalesce(score_team1, 0) as gf, coalesce(score_team2, 0) as ga from completed
      union all
      select team2_id, coalesce(score_team2, 0), coalesce(score_team1, 0) from completed
    ),
    agg as (
      select
        lt.team_id,
        count(d.team)::int                         as played,
        count(*) filter (where d.gf > d.ga)::int   as won,
        count(*) filter (where d.gf = d.ga)::int   as tied,
        count(*) filter (where d.gf < d.ga)::int   as lost,
        coalesce(sum(d.gf), 0)::int                as gf,
        coalesce(sum(d.ga), 0)::int                as ga
      from public.league_teams lt
      left join done d on d.team = lt.team_id
      where lt.league_id = ${leagueId}
      group by lt.team_id
    )
    update public.ranking r set
      games_played   = a.played,
      games_won      = a.won,
      games_tied     = a.tied,
      games_lost     = a.lost,
      goals_scored   = a.gf,
      goals_conceded = a.ga,
      points         = a.won * 3 + a.tied
    from agg a
    where r."leagueId" = ${leagueId} and r.team_id = a.team_id
      and (r.games_played, r.games_won, r.games_tied, r.games_lost, r.goals_scored, r.goals_conceded, r.points)
          is distinct from (a.played, a.won, a.tied, a.lost, a.gf, a.ga, a.won * 3 + a.tied)
  `;
}

// ---------- Scrierea ----------

type AppMatchRow = AppMatch & { id: string; linked: boolean };

/** Aruncată la finalul unui dry-run, ca tranzacția să fie anulată. */
class DryRunRollback extends Error {}

/**
 * Scrie un snapshot în baza aplicației, într-o singură tranzacție. Cu
 * `dryRun`, face exact aceleași operații și apoi anulează tranzacția, deci
 * raportul arată ce s-ar schimba.
 */
export async function write(
  sql: Sql,
  competition: Competition,
  snapshot: SourceSnapshot,
  options: { dryRun?: boolean; source?: string } = {},
): Promise<WriteResult> {
  // `source` diferit de al competiției: importul unic dintr-un fișier.
  const source = options.source ?? competition.source;
  if (!source) throw new Error(`competiția ${competition.id} nu are sursă`);
  const log: string[] = [];
  const warnings: string[] = [];
  let result: WriteResult | null = null;

  try {
    await sql.begin(async (tx) => {
      const leagueId = await resolveLeague(tx, competition, log);
      const teamId = await resolveTeams(
        tx,
        source,
        leagueId,
        [...snapshot.matches.flatMap((m) => [m.home, m.away]), ...(snapshot.standings ?? []).map((r) => r.team)],
        log,
      );

      // Meciurile ligii din aplicație și legăturile existente.
      const rows = await tx<
        {
          id: string; team1_id: string; team2_id: string; round: number | null; ts: string;
          location: string | null; score1: number | null; score2: number | null; state: MatchState | null;
        }[]
      >`
        select id, team1_id, team2_id, round, to_char("timestamp", 'YYYY-MM-DD HH24:MI:SS') as ts,
               _location as location, score_team1 as score1, score_team2 as score2, state::text as state
        from public.matches where league_id = ${leagueId}
      `;
      const links = await tx<{ external_id: string; match_id: string; postponed: boolean; forfeit: boolean }[]>`
        select external_id, match_id, postponed, forfeit from hub.match_links where source = ${source}
      `;
      const linkByExternal = new Map(links.map((l) => [l.external_id, l]));
      const linkedIds = new Set(links.map((l) => l.match_id));
      const appMatches = new Map<string, AppMatchRow>(
        rows.map((r) => [
          r.id,
          {
            id: r.id, team1Id: r.team1_id, team2Id: r.team2_id, round: r.round, timestamp: r.ts,
            location: r.location, score1: r.score1, score2: r.score2, state: r.state ?? 'SCHEDULED',
            linked: linkedIds.has(r.id),
          },
        ]),
      );

      let created = 0;
      let updated = 0;
      let linked = 0;
      const touched: string[] = [];
      const linkRows: Record<string, unknown>[] = [];

      for (const m of snapshot.matches) {
        const teams = { home: teamId.get(m.home.externalId)!, away: teamId.get(m.away.externalId)! };
        const link = linkByExternal.get(m.externalId);
        let existing = link ? (appMatches.get(link.match_id) ?? null) : null;

        if (!existing) {
          const candidates = [...appMatches.values()].filter((a) => !a.linked);
          const guess = toAppMatch(m, teams, null);
          existing = pickExisting(candidates, teams, m.roundNumber, guess?.timestamp ?? null);
          if (existing) {
            existing.linked = true;
            linked++;
          }
        }

        const target = toAppMatch(m, teams, existing);
        if (!target) {
          warnings.push(
            `meciul ${m.externalId} (${m.round}: ${m.home.name} – ${m.away.name}) e amânat fără dată; ` +
              `îl adaug când primește una`,
          );
          continue;
        }

        let matchId: string;
        let changed = false;
        // Ora se trimite ca text (`::text::timestamp`): un parametru de tip
        // timestamp ar fi trecut de postgres.js prin `new Date()`, în fusul
        // orar al procesului, și ar ajunge mutat cu câteva ore.
        if (!existing) {
          const [row] = await tx<{ id: string }[]>`
            insert into public.matches
              (team1_id, team2_id, league_id, round, "timestamp", _location, score_team1, score_team2, state)
            values (
              ${target.team1Id}, ${target.team2Id}, ${leagueId}, ${target.round},
              ${target.timestamp}::text::timestamp, ${target.location}, ${target.score1}, ${target.score2},
              ${target.state}::matchstate
            )
            returning id
          `;
          matchId = row!.id;
          created++;
          changed = true;
        } else {
          matchId = existing.id;
          if (!sameAppMatch(existing, target)) {
            await tx`
              update public.matches set
                team1_id    = ${target.team1Id},
                team2_id    = ${target.team2Id},
                round       = ${target.round},
                "timestamp" = ${target.timestamp}::text::timestamp,
                _location   = ${target.location},
                score_team1 = ${target.score1},
                score_team2 = ${target.score2},
                state       = ${target.state}::matchstate
              where id = ${matchId}
            `;
            updated++;
            changed = true;
          }
        }

        if (changed || !link || link.match_id !== matchId || link.postponed !== m.postponed || link.forfeit !== m.forfeit) {
          touched.push(m.externalId);
        }
        linkRows.push({
          source,
          external_id: m.externalId,
          match_id: matchId,
          competition_id: competition.id,
          postponed: m.postponed,
          forfeit: m.forfeit,
          source_url: m.sourceUrl,
          raw: tx.json(m.raw as Parameters<typeof tx.json>[0]),
        });
      }

      if (linkRows.length) {
        await tx`
          insert into hub.match_links ${tx(linkRows)}
          on conflict (source, external_id) do update set
            match_id       = excluded.match_id,
            competition_id = excluded.competition_id,
            postponed      = excluded.postponed,
            forfeit        = excluded.forfeit,
            source_url     = excluded.source_url,
            raw            = excluded.raw
        `;
      }
      if (touched.length) {
        await tx`
          update hub.match_links set updated_at = now()
          where source = ${source} and external_id in ${tx(touched)}
        `;
      }

      await recalculateRanking(tx, leagueId);
      await applyTeamDisplay(tx, leagueId, log);

      // Clasamentul oficial al sursei.
      let standingsRows = 0;
      if (snapshot.standings?.length) {
        const phases = [...new Set(snapshot.standings.map((r) => r.phase))];
        await tx`
          delete from hub.standings where competition_id = ${competition.id} and phase in ${tx(phases)}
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

      result = {
        leagueId,
        matchesCreated: created,
        matchesUpdated: updated,
        matchesLinked: linked,
        standingsRows,
        log,
        warnings,
      };
      if (options.dryRun) throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }
  return result!;
}

/**
 * Sync complet al unei competiții, cu jurnal în hub.sync_runs. Cu `dryRun`,
 * nu rămâne nimic scris, nici în jurnal.
 */
export async function syncCompetition(
  sql: Sql,
  competition: Competition,
  http: Http,
  options: { dryRun?: boolean } = {},
): Promise<SyncResult> {
  if (options.dryRun) {
    const snapshot = await collect(competition, http);
    const written = await write(sql, competition, snapshot, { dryRun: true });
    return { competitionId: competition.id, snapshot, ...written, warnings: [...snapshot.warnings, ...written.warnings] };
  }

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
        matches_changed = ${written.matchesCreated + written.matchesUpdated},
        standings_rows = ${written.standingsRows},
        warnings = ${sql.json([...written.log, ...warnings])}
      where id = ${run!.id}
    `;
    return { competitionId: competition.id, snapshot, ...written, warnings };
  } catch (error) {
    await sql`
      update hub.sync_runs set finished_at = now(), status = 'error', error = ${String(error)}
      where id = ${run!.id}
    `;
    throw error;
  }
}

// ---------- Competițiile fără sursă ----------

/**
 * O competiție ale cărei meciuri se introduc în aplicație: hub-ul doar
 * găsește (sau creează) liga și completează afișarea echipelor ei.
 */
export async function prepareManual(
  sql: Sql,
  competition: Competition,
  options: { dryRun?: boolean } = {},
): Promise<{ leagueId: string; log: string[] }> {
  const log: string[] = [];
  let leagueId = '';
  try {
    await sql.begin(async (tx) => {
      leagueId = await resolveLeague(tx, competition, log);
      await applyTeamDisplay(tx, leagueId, log);
      await tx`update hub.competitions set last_synced_at = now() where id = ${competition.id}`;
      if (options.dryRun) throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }
  return { leagueId, log };
}

// ---------- Lotul ----------

/** Cuvintele unui nume de persoană, fără diacritice: „Zimbru Grigore Florin” → {ZIMBRU, GRIGORE, FLORIN}. */
const nameWords = (name: string) => new Set(teamKey(name).split(' ').filter(Boolean));

/**
 * Leagă profilurile din hub.player_profiles de jucătorii echipei noastre din
 * aplicație, după nume: toate cuvintele numelui mai scurt trebuie să apară în
 * cel mai lung („Florin Zimbru” ↔ „Zimbru Grigore Florin”). O potrivire
 * ambiguă nu se leagă; se corectează de mână (player_id).
 */
export async function linkPlayerProfiles(
  sql: Sql,
  options: { dryRun?: boolean } = {},
): Promise<{ log: string[]; warnings: string[] }> {
  const log: string[] = [];
  const warnings: string[] = [];
  try {
    await sql.begin(async (tx) => {
      const players = await tx<{ id: string; name: string; linked: boolean }[]>`
        select p.id, u.name,
               exists (select 1 from hub.player_profiles pp where pp.player_id = p.id) as linked
        from public.players p
        join public.users u on u.id = p.id
        join public.teams t on t.id = p."teamId"
        where coalesce(t."isDefault", false) and not u."isDeleted"
      `;
      const profiles = await tx<{ id: string; name: string }[]>`
        select id, name from hub.player_profiles where player_id is null order by name
      `;
      const free = players.filter((p) => !p.linked);

      for (const profile of profiles) {
        const words = nameWords(profile.name);
        const found = free.filter((p) => {
          const other = nameWords(p.name);
          const [small, big] = words.size <= other.size ? [words, other] : [other, words];
          return small.size > 0 && [...small].every((w) => big.has(w));
        });
        if (found.length === 1) {
          const player = found[0]!;
          await tx`update hub.player_profiles set player_id = ${player.id} where id = ${profile.id}`;
          free.splice(free.indexOf(player), 1);
          log.push(`profil legat: „${profile.name}” → „${player.name}” (jucător ${player.id})`);
        } else if (found.length > 1) {
          warnings.push(
            `profilul „${profile.name}” se potrivește cu mai mulți jucători: ` +
              found.map((p) => `„${p.name}” (${p.id})`).join(', ') +
              `; update hub.player_profiles set player_id = <id> where name = '${profile.name.replace(/'/g, "''")}';`,
          );
        } else {
          warnings.push(`profilul „${profile.name}” nu are jucător în aplicație; nu apare pe site până îl adaugi în lot`);
        }
      }
      for (const player of free) {
        warnings.push(`jucătorul „${player.name}” (${player.id}) nu are profil: apare pe site fără vârstă, înălțime și poză`);
      }
      if (options.dryRun) throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }
  return { log, warnings };
}

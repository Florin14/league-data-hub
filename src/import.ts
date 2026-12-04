/**
 * Fișierele de import unic (data/import/*.json): aceeași formă ca meciurile
 * unei surse, scrisă de mână. Vezi `npm run import`.
 */
import type { SourceMatch, SourceSnapshot, SourceTeam } from './types.js';

type ImportTeam = { id: string; name: string; ours?: boolean };
type ImportMatch = {
  id: string;
  round: number;
  /** ISO 8601 cu fus orar. */
  kickoff: string;
  venue?: string | null;
  home: string;
  away: string;
  score?: [number, number] | null;
  forfeit?: boolean;
};
export type ImportFile = { note?: string; teams: ImportTeam[]; matches: ImportMatch[] };

const fail = (message: string): never => {
  throw new Error(`fișier de import invalid: ${message}`);
};

export function parseImport(data: unknown): SourceSnapshot {
  const file = data as ImportFile;
  if (!file || !Array.isArray(file.teams) || !Array.isArray(file.matches)) fail('lipsesc `teams` sau `matches`');

  const teams = new Map<string, SourceTeam>();
  for (const t of file.teams) {
    if (!t?.id || !t.name) fail(`echipă fără id sau nume: ${JSON.stringify(t)}`);
    teams.set(t.id, { externalId: t.id, name: t.name, ...(t.ours ? { isOurs: true } : {}) });
  }
  const team = (id: string, match: string) => teams.get(id) ?? fail(`meciul ${match}: echipa „${id}” nu e în \`teams\``);

  const seen = new Set<string>();
  const matches: SourceMatch[] = file.matches.map((m) => {
    if (!m?.id || seen.has(m.id)) fail(`meci fără id sau cu id repetat: ${m?.id}`);
    seen.add(m.id);
    if (!Number.isInteger(m.round)) fail(`meciul ${m.id}: \`round\` trebuie să fie un număr`);
    if (!m.kickoff || Number.isNaN(Date.parse(m.kickoff)) || !/[+-]\d\d:\d\d$|Z$/.test(m.kickoff)) {
      fail(`meciul ${m.id}: \`kickoff\` trebuie să fie o dată ISO cu fus orar`);
    }
    const score = m.score ?? null;
    if (score && !(score.length === 2 && score.every((n) => Number.isInteger(n) && n >= 0))) {
      fail(`meciul ${m.id}: \`score\` trebuie să fie [gazde, oaspeți]`);
    }
    return {
      externalId: m.id,
      round: `Etapa ${m.round}`,
      roundNumber: m.round,
      kickoff: m.kickoff,
      postponed: false,
      forfeit: m.forfeit ?? false,
      venue: m.venue ?? null,
      home: team(m.home, m.id),
      away: team(m.away, m.id),
      homeScore: score ? score[0] : null,
      awayScore: score ? score[1] : null,
      sourceUrl: null,
      raw: { ...m },
    };
  });

  return { matches, standings: null, warnings: [] };
}

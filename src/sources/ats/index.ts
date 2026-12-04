import type { Competition, Http, SourceAdapter, SourceSnapshot } from '../../types.js';
import { parseLeaguePage, parseStandingsPage } from './parse.js';

/** Ce trebuie pus în hub.competitions.source_config pentru o divizie ATS. */
export type AtsConfig = {
  /** Domeniul sezonului: www pentru sezonul curent, atsYYYY-YYYY pentru arhivă. */
  baseUrl: string;
  /** leagues.php?league_id=… */
  leagueId: number;
  /** clasament.php?divizia=… (null dacă divizia nu are clasament) */
  standingsDivizia: number | null;
};

function readConfig(competition: Competition): AtsConfig {
  const c = (competition.sourceConfig ?? {}) as Partial<AtsConfig>;
  if (!c.baseUrl || typeof c.leagueId !== 'number') {
    throw new Error(`${competition.id}: source_config trebuie să aibă baseUrl și leagueId`);
  }
  return {
    baseUrl: c.baseUrl.replace(/\/+$/, ''),
    leagueId: c.leagueId,
    standingsDivizia: typeof c.standingsDivizia === 'number' ? c.standingsDivizia : null,
  };
}

export const atsAdapter: SourceAdapter = {
  id: 'ats',

  async fetch(competition: Competition, http: Http): Promise<SourceSnapshot> {
    const config = readConfig(competition);

    const leagueHtml = await http.getText(`${config.baseUrl}/leagues.php?league_id=${config.leagueId}`);
    const league = parseLeaguePage(leagueHtml, config.baseUrl);
    if (!league.matches.length) {
      // Mai sigur să oprim decât să raportăm „niciun meci”: probabil s-a
      // schimbat structura paginii.
      throw new Error(`${competition.id}: niciun meci găsit; s-a schimbat structura paginii?`);
    }

    let standings: SourceSnapshot['standings'] = null;
    const warnings = [...league.warnings];
    if (config.standingsDivizia !== null) {
      const standingsHtml = await http.getText(
        `${config.baseUrl}/clasament.php?divizia=${config.standingsDivizia}`,
      );
      const parsed = parseStandingsPage(standingsHtml, config.leagueId);
      standings = parsed.rows;
      warnings.push(...parsed.warnings);
    }

    return { matches: league.matches, standings, warnings };
  },
};

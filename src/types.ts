/** Forma comună în care fiecare adaptor de sursă își întoarce datele. */

export type Phase = 'regular' | 'playoff' | 'playout';

/** O echipă așa cum apare în sursă; `externalId` e stabil în acea sursă. */
export type SourceTeam = {
  externalId: string;
  name: string;
  /** Echipa noastră: se leagă de echipa marcată `isDefault` în aplicație. */
  isOurs?: boolean;
};

export type SourceMatch = {
  /** Unic în sursă (ex. `details.php?match=93` → '93'). */
  externalId: string;
  round: string;
  roundNumber: number | null;
  /** ISO 8601 cu fus orar, sau null dacă sursa nu are o dată reală. */
  kickoff: string | null;
  postponed: boolean;
  /** Rezultat dat la masa verde (neprezentare). */
  forfeit: boolean;
  venue: string | null;
  home: SourceTeam;
  away: SourceTeam;
  homeScore: number | null;
  awayScore: number | null;
  sourceUrl: string | null;
  /** Textele brute citite, păstrate pentru depanare. */
  raw: Record<string, unknown>;
};

export type SourceStandingRow = {
  phase: Phase;
  position: number;
  team: SourceTeam;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
};

export type SourceSnapshot = {
  matches: SourceMatch[];
  /** null = sursa nu publică clasament; se calculează din meciuri. */
  standings: SourceStandingRow[] | null;
  warnings: string[];
};

/** Un rând din hub.competitions. */
export type Competition = {
  id: string;
  name: string;
  season: string;
  /** Adaptorul; null = meciurile se introduc în aplicație, hub-ul doar le publică. */
  source: string | null;
  sourceConfig: unknown;
  /** Liga din aplicație (public.leagues); null până la primul sync. */
  leagueId: string | null;
  leagueName: string;
  tournamentName: string;
};

export interface Http {
  getText(url: string): Promise<string>;
}

export interface SourceAdapter {
  /** Valoarea din hub.competitions.source. */
  readonly id: string;
  fetch(competition: Competition, http: Http): Promise<SourceSnapshot>;
}

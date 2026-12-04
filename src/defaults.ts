import type { Competition } from './types.js';

/**
 * Folosite doar de `npm run sync:dry` când nu există DATABASE_URL, ca să poți
 * verifica un adaptor fără bază de date. Sursa de adevăr rămâne
 * hub.competitions (vezi db/migrations/003_seed_ats.sql).
 */
export const DEV_COMPETITIONS: Competition[] = [
  {
    id: 'ats-a-2026-2027',
    name: 'ATS Divizia A',
    season: '2026-2027',
    source: 'ats',
    sourceConfig: { baseUrl: 'https://www.alltimesport.ro', leagueId: 29, standingsDivizia: 1 },
    leagueId: null,
    leagueName: 'DIVIZIA A 2026-2027',
    tournamentName: 'CAMPIONATUL FIRMELOR ATS',
  },
];

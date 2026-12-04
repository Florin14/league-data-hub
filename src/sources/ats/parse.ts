/**
 * Parsarea paginilor alltimesport.ro. Funcții pure, fără rețea, ca să poată
 * fi testate pe fișierele salvate în test/fixtures/ats.
 *
 * Structura (decembrie 2026):
 *   leagues.php?league_id=N  — `span.etapa` („Etapa nr. 3, perioada …”) urmat de
 *                               `table.divizie`, câte un `tr` pe meci.
 *   clasament.php?divizia=N  — toate diviziile; fiecare are `h5#divizia<league_id>`
 *                               urmat de `table.clasament`.
 */
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import { clean, fold } from '../../lib/text.js';
import { isValidDate, localToIso } from '../../lib/time.js';
import type { SourceMatch, SourceStandingRow, SourceTeam } from '../../types.js';

type ParsedKickoff = {
  kickoff: string | null;
  /** Sursa afișează 01.01.1970: meciul nu are încă o dată. */
  unscheduled: boolean;
  problem?: string;
};

/** „Vi 25.09.2026 , 09:00 PM” → ISO în ora României. */
export function parseKickoff(text: string): ParsedKickoff {
  const value = clean(text);
  const m = value.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\s*,?\s*(?:(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i);
  if (!m) return { kickoff: null, unscheduled: false, problem: `dată necunoscută: „${value}”` };

  const [, d, mo, y, h, mi, ampm] = m;
  const day = Number(d);
  const month = Number(mo);
  const year = Number(y);

  if (year <= 1970) return { kickoff: null, unscheduled: true };
  if (!isValidDate(year, month, day)) {
    return { kickoff: null, unscheduled: false, problem: `dată invalidă: „${value}”` };
  }
  if (h === undefined || mi === undefined) {
    return { kickoff: null, unscheduled: false, problem: `lipsește ora: „${value}”` };
  }

  let hour = Number(h);
  const minute = Number(mi);
  if (ampm) {
    const pm = ampm.toUpperCase() === 'PM';
    if (hour === 12) hour = pm ? 12 : 0;
    else if (pm) hour += 12;
  }
  if (hour > 23 || minute > 59) {
    return { kickoff: null, unscheduled: false, problem: `oră invalidă: „${value}”` };
  }
  return { kickoff: localToIso(year, month, day, hour, minute), unscheduled: false };
}

const scoreOf = (text: string): number | null => {
  const value = clean(text);
  return /^\d+$/.test(value) ? Number(value) : null;
};

const intOf = (text: string): number | null => {
  const m = clean(text).match(/-?\d+/);
  return m ? Number(m[0]) : null;
};

function teamFrom(link: cheerio.Cheerio<Element>): SourceTeam | null {
  const href = link.attr('href') ?? '';
  const id = href.match(/team-detail\.php\?id=(\d+)/)?.[1];
  const name = clean(link.text());
  if (!id || !name) return null;
  return { externalId: id, name };
}

export type LeagueParseResult = { matches: SourceMatch[]; warnings: string[] };

export function parseLeaguePage(html: string, baseUrl: string): LeagueParseResult {
  const $ = cheerio.load(html);
  const matches: SourceMatch[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  let round = '';
  let roundNumber: number | null = null;

  // În ordinea din document: un antet de etapă, apoi tabelul ei.
  $('span.etapa, table.divizie').each((_, el) => {
    const node = $(el);
    if (node.is('span.etapa')) {
      const n = clean(node.text()).match(/Etapa\s+nr\.?\s*(\d+)/i)?.[1];
      roundNumber = n ? Number(n) : null;
      round = n ? `Etapa ${n}` : clean(node.text()).split(',')[0] ?? '';
      return;
    }

    node.find('tr').each((__, tr) => {
      const row = $(tr);
      const homeLink = row.find('td.t1 a').first();
      const awayLink = row.find('td.t2 a').first();
      if (!homeLink.length || !awayLink.length) return;

      const detailsHref = row.find('a.detalii').attr('href') ?? '';
      const externalId = detailsHref.match(/match=(\d+)/)?.[1];
      const home = teamFrom(homeLink);
      const away = teamFrom(awayLink);
      if (!externalId || !home || !away) {
        warnings.push(`rând de meci incomplet ignorat (${round}): ${clean(row.text()).slice(0, 120)}`);
        return;
      }
      if (seen.has(externalId)) {
        warnings.push(`meciul ${externalId} apare de două ori; păstrat primul`);
        return;
      }
      seen.add(externalId);

      const numbers = row.find('span.number');
      const homeScore = scoreOf(numbers.eq(0).text());
      const awayScore = scoreOf(numbers.eq(1).text());
      const hasScore = homeScore !== null && awayScore !== null;

      const timeText = clean(row.find('div.time').text());
      const placeText = clean(row.find('div.place').text());
      const place = fold(placeText);

      const { kickoff, unscheduled, problem } = parseKickoff(timeText);
      if (problem) warnings.push(`meciul ${externalId}: ${problem}`);

      const postponedMark = place === 'AMANAT' || place === 'AMANATA';
      const forfeit = place === 'NEPREZENTARE';

      matches.push({
        externalId,
        round,
        roundNumber,
        kickoff,
        postponed: !hasScore && (postponedMark || unscheduled),
        forfeit,
        venue: postponedMark || forfeit || !placeText ? null : placeText,
        home,
        away,
        homeScore: hasScore ? homeScore : null,
        awayScore: hasScore ? awayScore : null,
        sourceUrl: new URL(detailsHref, baseUrl + '/').toString(),
        raw: { time: timeText, place: placeText, home: home.name, away: away.name },
      });
    });
  });

  return { matches, warnings };
}

export type StandingsParseResult = { rows: SourceStandingRow[] | null; warnings: string[] };

/** Clasamentul diviziei cu `leagueId`, de pe pagina comună tuturor diviziilor. */
export function parseStandingsPage(html: string, leagueId: number): StandingsParseResult {
  const $ = cheerio.load(html);
  const warnings: string[] = [];

  const heading = $(`h5#divizia${leagueId}`).first();
  if (!heading.length) {
    return { rows: null, warnings: [`clasament: nu există secțiunea divizia${leagueId}`] };
  }
  let table = heading.nextAll('table.clasament').first();
  if (!table.length) table = heading.parent().find('table.clasament').first();
  if (!table.length) {
    return { rows: null, warnings: [`clasament: lipsește tabelul pentru divizia${leagueId}`] };
  }

  const rows: SourceStandingRow[] = [];
  table.find('tr').each((_, tr) => {
    const cells = $(tr).children('td');
    const link = cells.eq(1).find('a').first();
    if (!link.length) return; // antetul

    const team = teamFrom(link);
    // Coloane: POZITIE, ECHIPA, PUNCTE („27p”), M, V, E, I, G.M., G.P., DIF
    const [position, points, played, won, drawn, lost, goalsFor, goalsAgainst] = [0, 2, 3, 4, 5, 6, 7, 8].map(
      (i) => intOf(cells.eq(i).text()),
    );
    if (
      !team || position == null || points == null || played == null || won == null ||
      drawn == null || lost == null || goalsFor == null || goalsAgainst == null
    ) {
      warnings.push(`clasament: rând ignorat: ${clean($(tr).text()).slice(0, 120)}`);
      return;
    }
    if (won + drawn + lost !== played) {
      warnings.push(`clasament: ${team.name} are V+E+Î ≠ M (${won}+${drawn}+${lost} ≠ ${played})`);
    }
    rows.push({ phase: 'regular', position, team, played, won, drawn, lost, goalsFor, goalsAgainst, points });
  });

  return { rows: rows.length ? rows : null, warnings };
}

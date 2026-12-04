/**
 * API-ul public, doar citire. Fiecare rută citește un view din schema `api`.
 * Handler-ele primesc un `Request` standard și întorc un `Response`, deci
 * rulează la fel pe Vercel (api/v1/*.ts) și local (src/api/dev-server.ts).
 */
import type { Sql } from '../db.js';

class BadRequest extends Error {}

/** Datele se schimbă de două ori pe zi; CDN-ul le poate ține jumătate de oră. */
const CACHE_OK = 'public, max-age=60, s-maxage=1800, stale-while-revalidate=86400';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function json(body: unknown, status = 200, cache = CACHE_OK): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, ...CORS },
  });
}

// ---------- Validarea parametrilor ----------

function intParam(url: URL, name: string): number | null {
  const value = url.searchParams.get(name);
  if (value === null || value === '') return null;
  if (!/^\d{1,9}$/.test(value)) throw new BadRequest(`${name} trebuie să fie un număr întreg`);
  return Number(value);
}

function idParam(url: URL, name: string): string | null {
  const value = url.searchParams.get(name);
  if (value === null || value === '') return null;
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/i.test(value)) throw new BadRequest(`${name} invalid`);
  return value;
}

function dateParam(url: URL, name: string): Date | null {
  const value = url.searchParams.get(name);
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(+date)) throw new BadRequest(`${name} trebuie să fie o dată ISO (ex. 2026-12-01)`);
  return date;
}

function boolParam(url: URL, name: string): boolean | null {
  const value = url.searchParams.get(name);
  if (value === null || value === '') return null;
  if (value !== 'true' && value !== 'false') throw new BadRequest(`${name} trebuie să fie true sau false`);
  return value === 'true';
}

const badRequest = (message: string): never => {
  throw new BadRequest(message);
};

// ---------- Imagini ----------

/** Siglele și avatarele se schimbă rar; CDN-ul le ține o zi. */
const CACHE_IMAGE = 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800';

/** Tipul imaginii după primii octeți. */
export function sniffImage(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  const head = new TextDecoder().decode(bytes.subarray(0, 256)).trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}

/**
 * Aplicația salvează imaginile ca text base64 (uneori cu prefixul
 * `data:image/...;base64,`) într-o coloană bytea. Acceptăm și octeți bruți.
 */
export function decodeStoredImage(stored: Uint8Array): { bytes: Uint8Array; type: string } | null {
  if (sniffImage(stored)) return { bytes: stored, type: sniffImage(stored)! };
  const text = new TextDecoder().decode(stored).trim().replace(/^data:[^,]*,/, '');
  if (!/^[A-Za-z0-9+/=\s_-]+$/.test(text)) return null;
  const bytes = new Uint8Array(Buffer.from(text, 'base64'));
  const type = sniffImage(bytes);
  return type ? { bytes, type } : null;
}

function image(stored: Uint8Array | undefined): Response {
  const decoded = stored?.length ? decodeStoredImage(stored) : null;
  if (!decoded) return json({ error: 'imagine inexistentă' }, 404, 'public, max-age=300, s-maxage=3600');
  return new Response(new Blob([new Uint8Array(decoded.bytes)]), {
    headers: {
      'Content-Type': decoded.type,
      'Cache-Control': CACHE_IMAGE,
      // Un SVG din bază nu are voie să ruleze scripturi.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      ...CORS,
    },
  });
}

const latest = (...lists: { updated_at: Date | null }[][]) =>
  lists
    .flat()
    .map((r) => r.updated_at)
    .filter((d): d is Date => d instanceof Date)
    .reduce<Date | null>((max, d) => (!max || d > max ? d : max), null);

// ---------- Rute ----------

type Route = (sql: Sql, url: URL) => Promise<unknown>;

export const routes = {
  /** Tot ce afișează site-ul Base Camp, într-o singură cerere. */
  feed: async (sql) => {
    const [matches, standings, players, [club]] = await Promise.all([
      sql<{ updated_at: Date | null }[]>`
        select * from api.feed_matches order by kickoff asc nulls last, id`,
      sql<{ updated_at: Date | null }[]>`
        select * from api.feed_standings order by competition, phase, position`,
      sql`select * from api.players order by position, number nulls last, name`,
      sql`select * from api.club order by id limit 1`,
    ]);
    return { club: club ?? null, matches, standings, players, updatedAt: latest(matches, standings) };
  },

  /** Lotul echipei noastre, cu statisticile din aplicație. */
  players: async (sql) => sql`select * from api.players order by position, number nulls last, name`,

  /** Echipa noastră (marcată isDefault în aplicație). */
  club: async (sql) => (await sql`select * from api.club order by id limit 1`)[0] ?? null,

  /** ?team_id= → sigla din aplicație, ca imagine. */
  logo: async (sql, url) => {
    const id = intParam(url, 'team_id') ?? badRequest('lipsește team_id');
    const [row] = await sql<{ logo: Buffer }[]>`select logo from api.team_logos where id = ${id}`;
    return image(row?.logo);
  },

  /** ?player_id= → avatarul din aplicație, ca imagine. */
  avatar: async (sql, url) => {
    const id = intParam(url, 'player_id') ?? badRequest('lipsește player_id');
    const [row] = await sql<{ avatar: Buffer }[]>`select avatar from api.player_avatars where id = ${id}`;
    return image(row?.avatar);
  },

  /** ?competition_id=&team_id=&from=&to=&played=true|false&limit= */
  matches: async (sql, url) => {
    const competition = idParam(url, 'competition_id');
    const team = intParam(url, 'team_id');
    const from = dateParam(url, 'from');
    const to = dateParam(url, 'to');
    const played = boolParam(url, 'played');
    const limit = Math.min(intParam(url, 'limit') ?? 500, 1000);
    const newestFirst = played === true;

    return sql`
      select * from api.matches
      where true
        ${competition ? sql`and competition_id = ${competition}` : sql``}
        ${competition ? sql`` : sql`and competition_active`}
        ${team !== null ? sql`and (home_team_id = ${team} or away_team_id = ${team})` : sql``}
        ${from ? sql`and kickoff >= ${from}` : sql``}
        ${to ? sql`and kickoff < ${to}` : sql``}
        ${played === true ? sql`and home_score is not null` : sql``}
        ${played === false ? sql`and home_score is null` : sql``}
      order by ${newestFirst ? sql`kickoff desc nulls last` : sql`kickoff asc nulls last`}, id
      limit ${limit}
    `;
  },

  /** ?competition_id= (implicit: toate competițiile active) */
  standings: async (sql, url) => {
    const competition = idParam(url, 'competition_id');
    return sql`
      select s.* from api.standings s
      ${competition
        ? sql`where s.competition_id = ${competition}`
        : sql`join api.competitions c on c.id = s.competition_id where c.active`}
      order by s.competition_id, s.phase, s.position
    `;
  },

  teams: async (sql) => sql`select * from api.teams order by name`,

  /** Competițiile și starea ultimului sync; util ca „health check”. */
  competitions: async (sql) => sql`select * from api.competitions order by active desc, id`,
} satisfies Record<string, Route>;

export type RouteName = keyof typeof routes;

export async function handle(sql: () => Sql, name: RouteName, request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'doar GET' }, 405, 'no-store');
  }
  try {
    const body = await routes[name](sql(), new URL(request.url));
    return body instanceof Response ? body : json(body);
  } catch (error) {
    if (error instanceof BadRequest) return json({ error: error.message }, 400, 'no-store');
    console.error(`api/${name}:`, error);
    return json({ error: 'eroare internă' }, 500, 'no-store');
  }
}

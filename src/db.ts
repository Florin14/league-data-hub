import postgres from 'postgres';
import type { Competition } from './types.js';

export type Sql = postgres.Sql;

type ConnectOptions = {
  /** Câte conexiuni simultane; sync-ul are nevoie de una, API-ul de câteva. */
  max?: number;
};

/**
 * Conexiune la Postgres (Neon). Merge și cu endpoint-ul direct, și cu cel
 * „-pooler” (PgBouncer în mod transaction), de aceea fără prepared statements.
 */
export function connect(url: string | undefined, options: ConnectOptions = {}): Sql {
  if (!url) throw new Error('lipsește connection string-ul bazei (vezi .env.example)');
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  return postgres(url, {
    prepare: false,
    max: options.max ?? 1,
    ssl: local ? false : 'require',
    connect_timeout: 20,
    idle_timeout: 20,
    onnotice: () => {},
  });
}

export async function activeCompetitions(sql: Sql, only?: string): Promise<Competition[]> {
  const rows = await sql<
    { id: string; name: string; season: string; source: string; source_config: unknown }[]
  >`
    select id, name, season, source, source_config
    from hub.competitions
    where active ${only ? sql`and id = ${only}` : sql``}
    order by id
  `;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    season: r.season,
    source: r.source,
    sourceConfig: r.source_config,
  }));
}

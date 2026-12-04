import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Sql } from './db.js';

const DIR = join(import.meta.dirname, '..', 'db', 'migrations');

/** Aplică, în ordine, fișierele din db/migrations care nu au rulat încă. */
export async function migrate(sql: Sql): Promise<string[]> {
  await sql`create schema if not exists hub`;
  await sql`
    create table if not exists hub.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `;
  const done = new Set((await sql<{ name: string }[]>`select name from hub.schema_migrations`).map((r) => r.name));

  const files = (await readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const content = await readFile(join(DIR, file), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(content);
      await tx`insert into hub.schema_migrations (name) values (${file})`;
    });
    applied.push(file);
  }
  return applied;
}

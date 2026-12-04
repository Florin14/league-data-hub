/**
 *   npm run sync                         citește toate competițiile active și scrie în bază
 *   npm run sync -- --competition <id>   doar una
 *   npm run sync:dry                     face tot sync-ul și apoi îl anulează: arată ce s-ar
 *                                        schimba în aplicație. Fără DATABASE_URL doar citește sursa.
 *   npm run sync:dry -- --out snap.json  salvează tot ce a citit, pentru inspecție
 *   npm run db:migrate                   aplică db/migrations/*.sql
 */
import { writeFile } from 'node:fs/promises';
import { activeCompetitions, connect, type Sql } from './db.js';
import { DEV_COMPETITIONS } from './defaults.js';
import { createHttp } from './lib/http.js';
import { migrate } from './migrate.js';
import { collect, syncCompetition } from './sync.js';
import type { Competition, SourceSnapshot } from './types.js';

try {
  process.loadEnvFile();
} catch {
  // Fără .env: variabilele vin din mediu (ex. GitHub Actions).
}

const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

function summarize(competition: Competition, snapshot: SourceSnapshot) {
  const m = snapshot.matches;
  const played = m.filter((x) => x.homeScore !== null).length;
  const postponed = m.filter((x) => x.postponed).length;
  const forfeits = m.filter((x) => x.forfeit).length;
  console.log(`\n■ ${competition.id} — ${competition.name} ${competition.season}`);
  console.log(
    `  meciuri: ${m.length} (jucate ${played}, de jucat ${m.length - played - postponed}, ` +
      `amânate ${postponed}, neprezentări ${forfeits})`,
  );
  if (snapshot.standings?.length) {
    console.log('  clasament:');
    for (const r of snapshot.standings) {
      console.log(
        `   ${String(r.position).padStart(2)}. ${r.team.name.padEnd(34)} ` +
          `${String(r.points).padStart(3)}p  ${r.played}m  ${r.goalsFor}-${r.goalsAgainst}`,
      );
    }
  } else {
    console.log('  clasament: —');
  }
}

function printWarnings(warnings: string[]) {
  if (!warnings.length) return;
  console.log(`  atenționări (${warnings.length}):`);
  for (const w of warnings) console.log(`   ! ${w}`);
}

async function runSync() {
  const dryRun = flag('dry-run');
  const only = option('competition');
  const out = option('out');
  const http = createHttp();

  let sql: Sql | null = null;
  let competitions: Competition[];
  if (process.env.DATABASE_URL) {
    sql = connect(process.env.DATABASE_URL);
    competitions = await activeCompetitions(sql, only);
  } else if (dryRun) {
    console.log('(fără DATABASE_URL: folosesc competițiile din src/defaults.ts)');
    competitions = DEV_COMPETITIONS.filter((c) => !only || c.id === only);
  } else {
    throw new Error('lipsește DATABASE_URL (vezi .env.example); pentru test fără bază: npm run sync:dry');
  }
  if (!competitions.length) throw new Error(only ? `competiția ${only} nu există sau nu e activă` : 'nicio competiție activă');

  const dump: Record<string, SourceSnapshot> = {};
  let failures = 0;
  try {
    for (const competition of competitions) {
      try {
        if (!sql) {
          const snapshot = await collect(competition, http);
          dump[competition.id] = snapshot;
          summarize(competition, snapshot);
          printWarnings(snapshot.warnings);
        } else {
          const result = await syncCompetition(sql, competition, http, { dryRun });
          dump[competition.id] = result.snapshot;
          summarize(competition, result.snapshot);
          console.log(`  liga din aplicație: id ${result.leagueId}`);
          for (const line of result.log) console.log(`   · ${line}`);
          console.log(
            `  ${dryRun ? 'DRY-RUN, nimic scris. S-ar fi' : 'Scris:'} ` +
              `${result.matchesCreated} meciuri create, ${result.matchesUpdated} actualizate ` +
              `(${result.matchesLinked} existau deja în aplicație și au fost legate de sursă), ` +
              `${result.standingsRows} rânduri de clasament oficial`,
          );
          printWarnings(result.warnings);
        }
      } catch (error) {
        failures++;
        console.error(`\n✗ ${competition.id}: ${error instanceof Error ? error.message : error}`);
      }
    }
  } finally {
    await sql?.end();
  }

  if (out) {
    await writeFile(out, JSON.stringify(dump, null, 2));
    console.log(`\nsnapshot salvat în ${out}`);
  }
  if (failures) {
    console.error(`\n${failures} din ${competitions.length} competiții au eșuat`);
    process.exitCode = 1;
  }
}

async function runMigrate() {
  const sql = connect(process.env.DATABASE_URL);
  try {
    const applied = await migrate(sql);
    console.log(applied.length ? `aplicate: ${applied.join(', ')}` : 'baza e deja la zi');
  } finally {
    await sql.end();
  }
}

try {
  if (command === 'sync') await runSync();
  else if (command === 'migrate') await runMigrate();
  else {
    console.error('folosire: tsx src/cli.ts <sync|migrate> [--dry-run] [--competition <id>] [--out <fișier>]');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

import { connect, type Sql } from '../db.js';
import { handle, type RouteName } from './handlers.js';

// O conexiune refolosită cât timp instanța funcției e caldă.
let sql: Sql | null = null;
const db = () => (sql ??= connect(process.env.DATABASE_URL_READONLY, { max: 3 }));

/** Exporturile unei funcții Vercel pentru ruta dată: `export const { GET, OPTIONS } = route('feed')`. */
export function route(name: RouteName) {
  const fn = (request: Request) => handle(db, name, request);
  return { GET: fn, HEAD: fn, OPTIONS: fn };
}

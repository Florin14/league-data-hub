/**
 * Serverul API local, fără Vercel: `npm run api:dev` → http://localhost:8787/api/v1/feed
 * Folosește DATABASE_URL_READONLY din .env, ca în producție.
 */
import { createServer } from 'node:http';
import { connect } from '../db.js';
import { handle, routes, type RouteName } from './handlers.js';

try {
  process.loadEnvFile();
} catch {
  // fără .env
}

const port = Number(process.env.PORT ?? 8787);
const sql = connect(process.env.DATABASE_URL_READONLY, { max: 3 });

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const name = url.pathname.match(/^\/api\/v1\/([a-z]+)\/?$/)?.[1];
  if (!name || !(name in routes)) {
    res.writeHead(404, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({ error: 'rute: ' + Object.keys(routes).map((r) => `/api/v1/${r}`).join(', ') }),
    );
    return;
  }
  const response = await handle(() => sql, name as RouteName, new Request(url, { method: req.method }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
}).listen(port, () => {
  console.log(`API local: http://localhost:${port}/api/v1/feed`);
});

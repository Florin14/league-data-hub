import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeStoredImage, sniffImage } from '../src/api/handlers.js';
import { parseImport } from '../src/import.js';

test('fișierul de import AJM e valid și complet', () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'data', 'import', 'ajm-2026-2027.json'), 'utf8'));
  const snapshot = parseImport(file);
  assert.equal(snapshot.matches.length, 8);
  assert.equal(snapshot.matches.filter((m) => m.homeScore !== null).length, 4);
  const ours = snapshot.matches.find((m) => m.externalId === 'ajm-01-basecamp-regional')!;
  assert.equal(ours.home.isOurs, true);
  assert.equal(ours.homeScore, 1);
  assert.equal(ours.awayScore, 5);
  assert.equal(ours.roundNumber, 1);
});

test('importul respinge date fără fus orar și echipe necunoscute', () => {
  const base = { teams: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
  const match = { id: 'm', round: 1, kickoff: '2026-10-21T20:30:00+03:00', home: 'a', away: 'b' };
  assert.doesNotThrow(() => parseImport({ ...base, matches: [match] }));
  assert.throws(() => parseImport({ ...base, matches: [{ ...match, kickoff: '2026-10-21 20:30' }] }), /fus orar/);
  assert.throws(() => parseImport({ ...base, matches: [{ ...match, away: 'x' }] }), /„x”/);
  assert.throws(() => parseImport({ ...base, matches: [match, match] }), /repetat/);
});

test('imaginile din aplicație: base64 cu sau fără prefix, sau octeți bruți', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const b64 = Buffer.from(png).toString('base64');
  const enc = (s: string) => new TextEncoder().encode(s);

  assert.equal(sniffImage(png), 'image/png');
  assert.deepEqual(decodeStoredImage(enc(b64))?.bytes, png);
  assert.equal(decodeStoredImage(enc(`data:image/png;base64,${b64}`))?.type, 'image/png');
  assert.equal(decodeStoredImage(png)?.type, 'image/png');
  assert.equal(decodeStoredImage(enc('nu e o imagine')), null);
});

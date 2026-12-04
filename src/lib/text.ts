/** Spații multiple → unul singur, fără spații la capete. */
export const clean = (value: string | undefined | null): string =>
  (value ?? '').replace(/\s+/g, ' ').trim();

/** Pentru comparații: fără diacritice, cu majuscule. */
export const fold = (value: string): string =>
  clean(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase();

/** Prefixe care nu spun nimic despre echipă când alegem abrevierea. */
const NOISE = new Set([
  'ACS', 'AS', 'CS', 'FC', 'CSM', 'ASOCIATIA', 'ASOC', 'CLUB', 'CLUBUL', 'SPORTIV',
  'SPORTIVA', 'ACADEMIA', 'SC', 'SRL',
]);

/**
 * Un nume de afișare provizoriu pentru o echipă nouă, scrisă cu majuscule în
 * sursă: „BLACK WOLVES” → „Black Wolves”, „ACS LION CUBS” → „ACS Lion Cubs”.
 * Sigle scurte și nume cu cifre sau puncte rămân cum sunt.
 */
export function displayName(sourceName: string): string {
  const name = clean(sourceName);
  if (name !== name.toUpperCase()) return name;
  return name
    .split(' ')
    .map((word) =>
      word.length <= 3 || /[\d.]/.test(word)
        ? word
        : word.charAt(0) + word.slice(1).toLowerCase(),
    )
    .join(' ');
}

/** O abreviere de 3 litere, din primul cuvânt relevant: „BLACK WOLVES” → „BLA”. */
export function shortName(sourceName: string): string {
  const words = fold(sourceName)
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  const meaningful = words.filter((w) => !NOISE.has(w));
  const word = meaningful[0] ?? words[0] ?? 'XXX';
  return word.slice(0, 3).padEnd(3, 'X');
}

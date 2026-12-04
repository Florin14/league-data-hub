import type { SourceAdapter } from '../types.js';
import { atsAdapter } from './ats/index.js';

/**
 * Adaptoarele disponibile, după hub.competitions.source.
 * O sursă nouă (alt site, un API) = un fișier nou aici, care întoarce un
 * SourceSnapshot. Restul (echipe, baza de date, views) rămâne neschimbat.
 */
const adapters: SourceAdapter[] = [atsAdapter];

export function adapterFor(source: string): SourceAdapter {
  const adapter = adapters.find((a) => a.id === source);
  if (!adapter) throw new Error(`nu există adaptor pentru sursa „${source}”`);
  return adapter;
}

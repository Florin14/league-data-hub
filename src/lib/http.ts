import type { Http } from '../types.js';

const DEFAULT_USER_AGENT = 'league-data-hub/0.1';

type Options = {
  userAgent?: string;
  /** Pauza minimă între două cereri către același host. */
  minDelayMs?: number;
  retries?: number;
  timeoutMs?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Client HTTP politicos: o cerere pe rând per host, cu pauză între ele,
 * reîncercări la erori temporare și timeout.
 */
export function createHttp(options: Options = {}): Http {
  const userAgent = options.userAgent || process.env.HTTP_USER_AGENT || DEFAULT_USER_AGENT;
  const minDelayMs = options.minDelayMs ?? 1500;
  const retries = options.retries ?? 2;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const lastRequestAt = new Map<string, number>();

  async function getText(url: string): Promise<string> {
    const host = new URL(url).host;

    for (let attempt = 0; ; attempt++) {
      const wait = (lastRequestAt.get(host) ?? 0) + minDelayMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastRequestAt.set(host, Date.now());

      try {
        const response = await fetch(url, {
          headers: { 'User-Agent': userAgent, Accept: 'text/html,application/xhtml+xml' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.ok) return await response.text();

        const retryable = response.status >= 500 || response.status === 429;
        if (!retryable || attempt >= retries) {
          throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
        }
      } catch (error) {
        if (attempt >= retries) throw error;
      }
      await sleep(2000 * (attempt + 1));
    }
  }

  return { getText };
}

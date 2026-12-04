/**
 * Conversia unei ore locale (cum o afișează sursele românești) în ISO 8601 cu
 * offset-ul corect, inclusiv la trecerea între ora de vară și cea de iarnă.
 */

export const TIME_ZONE = 'Europe/Bucharest';

const pad = (n: number, width = 2) => String(Math.abs(n)).padStart(width, '0');

/** Diferența, în minute, dintre ora locală din `timeZone` și UTC, la momentul dat. */
function offsetMinutes(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const asLocal = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asLocal - utcMs) / 60_000);
}

/** Ex. (2026, 9, 25, 21, 0) → '2026-09-25T21:00:00+03:00'. */
export function localToIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone = TIME_ZONE,
): string {
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  // Prima estimare tratează ora locală ca UTC; a doua corectează cazul în care
  // estimarea cade de partea cealaltă a schimbării de oră.
  let offset = offsetMinutes(wallClock, timeZone);
  offset = offsetMinutes(wallClock - offset * 60_000, timeZone);

  const sign = offset < 0 ? '-' : '+';
  return (
    `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00` +
    `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  );
}

/**
 * Ora locală fără fus orar, cum o ține aplicația football_tracking în
 * `matches.timestamp`: '2026-09-23T20:00:00+03:00' → '2026-09-23 20:00:00'.
 */
export function isoToLocal(iso: string, timeZone = TIME_ZONE): string {
  const utcMs = Date.parse(iso);
  if (Number.isNaN(utcMs)) throw new Error(`dată invalidă: ${iso}`);
  const local = new Date(utcMs + offsetMinutes(utcMs, timeZone) * 60_000);
  return local.toISOString().slice(0, 19).replace('T', ' ');
}

/** Data este una calendaristică validă (fără 31.02 etc.). */
export function isValidDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

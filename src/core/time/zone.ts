/**
 * Time-zone helpers. Instants are UTC ISO strings at minute precision (`2025-06-22T00:30Z`);
 * dates are `YYYY-MM-DD`. Uses only `Intl.DateTimeFormat`, which is part of the ES library.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    // Throws RangeError for an unknown zone.
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

function parseInstant(instant: string): number {
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) throw new RangeError(`Invalid instant: ${instant}`);
  return ms;
}

function formatInstant(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16) + 'Z';
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The `YYYY-MM-DD` calendar date at the UTC instant in the IANA zone `tz`. */
export function localDateOf(instant: string, tz: string): string {
  const parts = formatterFor(tz).formatToParts(new Date(parseInstant(instant)));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year').padStart(4, '0')}-${get('month')}-${get('day')}`;
}

function utcInstant(date: string, dayOffset: number, utcMinutes: number): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new RangeError(`Invalid date: ${date}`);
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return base + dayOffset * DAY + utcMinutes * MINUTE;
}

/**
 * The UTC instant with clock time `utcMinutes` (minutes after 00:00Z) whose local date in `tz`
 * is `localDate`. Tries the UTC dates localDate-1, localDate, localDate+1 in that order; falls
 * back to the UTC date `localDate` when `tz` is undefined or nothing matches.
 */
export function resolveUtcClock(
  localDate: string,
  utcMinutes: number,
  tz: string | undefined,
): string {
  if (tz !== undefined) {
    for (const offset of [-1, 0, 1]) {
      const ms = utcInstant(localDate, offset, utcMinutes);
      const instant = formatInstant(ms);
      if (localDateOf(instant, tz) === localDate) return instant;
    }
  }
  return formatInstant(utcInstant(localDate, 0, utcMinutes));
}

/** The first instant at or after `previous` with the UTC clock time `utcMinutes`. */
export function instantAfter(previous: string, utcMinutes: number): string {
  const prev = parseInstant(previous);
  const dayStart = prev - (((prev % DAY) + DAY) % DAY);
  const sameDay = dayStart + utcMinutes * MINUTE;
  return formatInstant(sameDay >= prev ? sameDay : sameDay + DAY);
}

/** Whole minutes from `a` to `b` (negative if `b` is earlier). */
export function minutesBetween(a: string, b: string): number {
  return Math.round((parseInstant(b) - parseInstant(a)) / MINUTE);
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** Local wall-clock parts at `ms` in `tz`, as if they were UTC: the offset is the difference. */
function wallClockMs(ms: number, tz: string): number {
  let f = clockFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    clockFormatters.set(tz, f);
  }
  const parts = f.formatToParts(new Date(ms));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
}

/** Minutes after local midnight at the instant in `tz` (0–1439). */
export function localMinutesOf(instant: string, tz: string): number {
  const ms = parseInstant(instant);
  return Math.round((((wallClockMs(ms, tz) % DAY) + DAY) % DAY) / MINUTE) % 1440;
}

/** Minutes after UTC midnight at the instant (0–1439). */
export function utcMinutesOf(instant: string): number {
  const ms = parseInstant(instant);
  return Math.round((((ms % DAY) + DAY) % DAY) / MINUTE) % 1440;
}

/**
 * The instant at local clock time `localMinutes` on `localDate` in `tz`. In the hour a
 * daylight-saving change skips, the clock time is read with the offset in force before it;
 * in the hour that repeats, the first of the two is taken.
 */
export function instantAtLocal(localDate: string, localMinutes: number, tz: string): string {
  const wall = utcInstant(localDate, 0, localMinutes);
  // The offset an hour or so either side of the answer is one of at most two values.
  const candidates = [wall - DAY / 2, wall, wall + DAY / 2]
    .map((probe) => wall - (wallClockMs(probe, tz) - probe))
    .filter((ms) => wallClockMs(ms, tz) === wall)
    .sort((a, b) => a - b);
  const offsetBefore = wallClockMs(wall - DAY / 2, tz) - (wall - DAY / 2);
  return formatInstant(candidates[0] ?? wall - offsetBefore);
}

/** The first instant at or after `previous` that shows `localMinutes` on the clock in `tz`. */
export function instantAfterLocal(previous: string, localMinutes: number, tz: string): string {
  const startDate = localDateOf(previous, tz);
  for (const offset of [0, 1, 2]) {
    const date = formatInstant(utcInstant(startDate, offset, 0)).slice(0, 10);
    const candidate = instantAtLocal(date, localMinutes, tz);
    if (parseInstant(candidate) >= parseInstant(previous)) return candidate;
  }
  return instantAtLocal(startDate, localMinutes, tz);
}

/** Whole days from date `a` to date `b` (`YYYY-MM-DD`): `+1` when `b` is the next day. */
export function dayOffset(a: string, b: string): number {
  return Math.round((utcInstant(b, 0, 0) - utcInstant(a, 0, 0)) / DAY);
}

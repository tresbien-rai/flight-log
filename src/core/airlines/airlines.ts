import type { OperatingRule, Seat } from '../model';
import { STARTER_AIRLINES } from './catalog';
import type { Airline, EmploymentPeriod } from './types';

export interface AirlineDirectory {
  all: readonly Airline[];
  byIcao(code: string): Airline | undefined;
  byIata(code: string): Airline | undefined;
}

const upper = (s: string) => s.trim().toUpperCase();

/**
 * The airlines the app knows: the starter list with the pilot's own airlines on top. An
 * airline of the pilot's with the same ICAO code replaces the starter one.
 */
export function airlineDirectory(
  own: readonly Airline[] = [],
  starter: readonly Airline[] = STARTER_AIRLINES,
): AirlineDirectory {
  const byIcao = new Map<string, Airline>();
  for (const airline of [...starter, ...own]) byIcao.set(upper(airline.icao), airline);
  const all = [...byIcao.values()].sort((a, b) => a.name.localeCompare(b.name));
  const byIata = new Map<string, Airline>();
  // Own airlines win an IATA clash as well: they come last.
  for (const airline of [...starter, ...own]) {
    if (airline.iata) byIata.set(upper(airline.iata), byIcao.get(upper(airline.icao)) ?? airline);
  }
  return {
    all,
    byIcao: (code) => byIcao.get(upper(code)),
    byIata: (code) => byIata.get(upper(code)),
  };
}

/**
 * The job held on `date`. Periods should not overlap; if they do, the one that started
 * latest wins, which is the usual meaning (a new job started before the old one was closed).
 */
export function employmentOn(
  periods: readonly EmploymentPeriod[],
  date: string,
): EmploymentPeriod | undefined {
  let found: EmploymentPeriod | undefined;
  for (const period of periods) {
    if (period.from > date || (period.to !== undefined && period.to < date)) continue;
    if (!found || period.from > found.from) found = period;
  }
  return found;
}

/** The partners flown for in a job: its own list, else the airline's. */
export function partnersOf(period: EmploymentPeriod, airlines: AirlineDirectory): string[] {
  return (period.partners ?? airlines.byIcao(period.airline)?.partners ?? []).map(upper);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RULES: readonly OperatingRule[] = ['91', '121', '135', 'other'];
const SEATS: readonly Seat[] = ['PIC', 'SIC'];
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const codes = (v: unknown): string[] | undefined =>
  Array.isArray(v)
    ? v.filter((c): c is string => typeof c === 'string' && c.trim() !== '').map(upper)
    : undefined;

/** The pilot's airlines from storage; anything malformed is dropped. */
export function completeAirlines(stored: unknown): Airline[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((item): Airline[] => {
    if (!isRecord(item) || typeof item.icao !== 'string' || typeof item.name !== 'string') {
      return [];
    }
    const airline: Airline = { icao: upper(item.icao), name: item.name.trim() };
    if (typeof item.iata === 'string' && item.iata.trim()) airline.iata = upper(item.iata);
    const partners = codes(item.partners);
    if (partners) airline.partners = partners;
    return [airline];
  });
}

/** The employment timeline from storage, oldest first; anything malformed is dropped. */
export function completeEmployment(stored: unknown): EmploymentPeriod[] {
  if (!Array.isArray(stored)) return [];
  return stored
    .flatMap((item, i): EmploymentPeriod[] => {
      if (
        !isRecord(item) ||
        typeof item.airline !== 'string' ||
        typeof item.from !== 'string' ||
        !DATE.test(item.from)
      ) {
        return [];
      }
      const period: EmploymentPeriod = {
        id: typeof item.id === 'string' ? item.id : `job-${i + 1}`,
        airline: upper(item.airline),
        from: item.from,
        rule: RULES.includes(item.rule as OperatingRule) ? (item.rule as OperatingRule) : '121',
      };
      if (typeof item.to === 'string' && DATE.test(item.to)) period.to = item.to;
      if (SEATS.includes(item.seat as Seat)) period.seat = item.seat as Seat;
      const partners = codes(item.partners);
      if (partners) period.partners = partners;
      return [period];
    })
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

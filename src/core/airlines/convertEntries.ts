/**
 * Imported marketing flight numbers put into operating form by the pilot's employment
 * (DESIGN §5, "Flight numbers"): a SkyWest leg exported as `DL5123` becomes `SKW5123`
 * marketed by DL. Only airline flights (Part 121 or 135) are converted, so a number on a GA
 * flight is never read as an airline's.
 */
import type { Entry } from '../model';
import type { AirlineDirectory } from './airlines';
import { convertFlightNumber } from './flightNumbers';
import type { EmploymentPeriod } from './types';

export function convertEntryFlightNumbers(
  entries: readonly Entry[],
  employment: readonly EmploymentPeriod[],
  airlines: AirlineDirectory,
): { entries: Entry[]; converted: number } {
  let converted = 0;
  const out = entries.map((entry) => {
    if (entry.kind !== 'flight' || !entry.flightNumber || entry.marketingCarrier) return entry;
    if (entry.rule !== '121' && entry.rule !== '135') return entry;
    const next = convertFlightNumber(
      { flightNumber: entry.flightNumber },
      entry.date,
      employment,
      airlines,
    );
    if (next.flightNumber === entry.flightNumber && next.marketingCarrier === undefined) {
      return entry;
    }
    converted++;
    const result: Entry = { ...entry, flightNumber: next.flightNumber };
    if (next.marketingCarrier) result.marketingCarrier = next.marketingCarrier;
    return result;
  });
  return { entries: out, converted };
}

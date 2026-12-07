/**
 * Hobbs and tach readings as typed on the entry form. Readings are stored in tenths of an hour
 * (1234.5 h is 12345); see docs/DESIGN.md §4.2.
 */
import type { Entry } from '../model';

/** `1234.5` → 12345, `87` → 870; null when it is not hours and tenths. Blank is undefined. */
export function parseMeter(text: string): number | null | undefined {
  const s = text.trim().replace(',', '.');
  if (s === '') return undefined;
  const m = /^(\d{1,6})(?:\.(\d))?$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 10 + Number(m[2] ?? 0);
}

/** 12345 → `1234.5`. */
export function formatMeter(tenths: number): string {
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

export interface PreviousMeters {
  hobbsIn?: number;
  tachIn?: number;
}

/**
 * The readings the last flight before this one in the same aircraft ended on: offered as this
 * flight's hobbs-out and tach-out. "Before" is by date, then out time, then when it was made.
 */
export function previousMeters(
  entries: readonly Entry[],
  airframeId: string | undefined,
  date: string,
  except?: string,
): PreviousMeters {
  if (!airframeId) return {};
  let last: Entry | undefined;
  const key = (e: Entry) => `${e.date} ${e.out ?? ''} ${e.createdAt}`;
  for (const e of entries) {
    if (e.airframeId !== airframeId || e.id === except || e.deletedAt !== undefined) continue;
    if (e.date > date || (e.hobbsIn === undefined && e.tachIn === undefined)) continue;
    if (!last || key(e) > key(last)) last = e;
  }
  const out: PreviousMeters = {};
  if (last?.hobbsIn !== undefined) out.hobbsIn = last.hobbsIn;
  if (last?.tachIn !== undefined) out.tachIn = last.tachIn;
  return out;
}

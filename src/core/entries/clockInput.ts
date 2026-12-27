/**
 * Clock times as the pilot types them: `1514`, `15:14` or `514`, in UTC or in local time at the
 * relevant airport (departure for out and off, arrival for on and in). See docs/DESIGN.md §4.2.
 *
 * The first time typed is placed on the logbook date (the local date at departure); each later
 * one is the first moment at or after the one before that shows that clock time, so a leg that
 * crosses midnight needs no date. Only UTC instants are stored.
 */
import {
  dayOffset,
  instantAfter,
  instantAfterLocal,
  instantAtLocal,
  localDateOf,
  localMinutesOf,
  minutesBetween,
  resolveUtcClock,
  utcMinutesOf,
} from '../time';
import type { Clock } from './derive';

export type ClockMode = 'utc' | 'local';
export const CLOCK_KEYS = ['out', 'off', 'on', 'in'] as const;
export type ClockKey = (typeof CLOCK_KEYS)[number];
export type ClockInputs = Partial<Record<ClockKey, string>>;

/** Minutes after midnight, or null when the text is not a clock time. Blank is undefined. */
export function parseClockText(text: string): number | null | undefined {
  const s = text.trim();
  if (s === '') return undefined;
  const m = /^(\d{1,2}):?(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** `HH:MM` for minutes after midnight. */
export function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export interface ClockZones {
  /** Time zone of the departure airport, when it is known. */
  from?: string;
  /** Time zone of the arrival airport; the departure's is used when absent. */
  to?: string;
}

const CLOCK_NAMES: Record<ClockKey, string> = { out: 'Out', off: 'Off', on: 'On', in: 'In' };

/**
 * The longest a leg can plausibly take from one time to a later one, in minutes. A time typed
 * a little before the one it should follow would otherwise be read as nearly a day later.
 * Taxiing out or in takes hours at the very worst; the longest scheduled flights are under 19.
 */
const TAXI_LIMIT = 12 * 60;
const FLIGHT_LIMIT = 20 * 60;
const limitBetween = (a: ClockKey, b: ClockKey) =>
  (a === 'out' && b === 'off') || (a === 'on' && b === 'in') ? TAXI_LIMIT : FLIGHT_LIMIT;

const zoneFor = (key: ClockKey, zones: ClockZones) =>
  key === 'out' || key === 'off' ? zones.from : (zones.to ?? zones.from);

/**
 * The instants the typed times stand for. `errors` names times that could not be read, that are
 * local without a known airport to say which zone, or that are out of order: a leg may cross
 * midnight, but a time that would then be most of a day after the one before is a mistake.
 */
export function resolveClock(
  date: string,
  inputs: ClockInputs,
  mode: ClockMode,
  zones: ClockZones,
): { clock: Clock; errors: Partial<Record<ClockKey, string>> } {
  const clock: Clock = {};
  const errors: Partial<Record<ClockKey, string>> = {};
  let previous: string | undefined;
  let previousKey: ClockKey | undefined;
  for (const key of CLOCK_KEYS) {
    const minutes = parseClockText(inputs[key] ?? '');
    if (minutes === undefined) continue;
    if (minutes === null) {
      errors[key] = 'Type the time as four digits, e.g. 1514.';
      continue;
    }
    const tz = zoneFor(key, zones);
    let instant: string;
    if (mode === 'local') {
      if (!tz) {
        errors[key] = 'Local times need a known airport. Switch to UTC or check the airport.';
        continue;
      }
      instant = previous
        ? instantAfterLocal(previous, minutes, tz)
        : instantAtLocal(date, minutes, tz);
    } else {
      instant = previous
        ? instantAfter(previous, minutes)
        : resolveUtcClock(date, minutes, zones.from);
    }
    if (
      previous &&
      previousKey &&
      minutesBetween(previous, instant) > limitBetween(previousKey, key)
    ) {
      errors[key] =
        `${CLOCK_NAMES[key]} is earlier than ${CLOCK_NAMES[previousKey]}. Check both times.`;
    }
    clock[key] = instant;
    previous = instant;
    previousKey = key;
  }
  return { clock, errors };
}

export interface ClockView {
  utc: string;
  /** Absent without a known time zone. */
  local?: string;
  /** Days after the logbook date on the UTC calendar: `1` for a "+1". */
  utcDay: number;
  /** Days after the logbook date on the local calendar. */
  localDay?: number;
}

/** An instant as both clocks show it, with day markers against the logbook date. */
export function clockView(instant: string, date: string, tz: string | undefined): ClockView {
  const view: ClockView = {
    utc: clockText(utcMinutesOf(instant)),
    utcDay: dayOffset(date, instant.slice(0, 10)),
  };
  if (tz) {
    view.local = clockText(localMinutesOf(instant, tz));
    view.localDay = dayOffset(date, localDateOf(instant, tz));
  }
  return view;
}

/** The typed text for an instant, in the chosen mode: for editing an existing entry. */
export function clockInputsOf(clock: Clock, mode: ClockMode, zones: ClockZones): ClockInputs {
  const inputs: ClockInputs = {};
  for (const key of CLOCK_KEYS) {
    const instant = clock[key];
    if (!instant) continue;
    const tz = zoneFor(key, zones);
    const minutes = mode === 'local' && tz ? localMinutesOf(instant, tz) : utcMinutesOf(instant);
    inputs[key] = clockText(minutes).replace(':', '');
  }
  return inputs;
}

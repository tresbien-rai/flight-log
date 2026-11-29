/**
 * What an entry's times and airports say about it: the total from block times, night time
 * along the route, whether the takeoff and landing were at night, and cross-country. Pure.
 * See docs/DESIGN.md §4.1 and §5.
 */
import { distanceNm } from '../airports';
import { isNight, isNightForLandings, minutesBetween } from '../time';

export interface Place {
  lat: number;
  lon: number;
}

export interface Clock {
  out?: string;
  off?: string;
  on?: string;
  in?: string;
}

const MINUTE = 60_000;
const RAD = Math.PI / 180;

/** in − out in whole minutes, when both are known and in order. */
export function blockMinutes(clock: Clock): number | undefined {
  if (!clock.out || !clock.in) return undefined;
  const minutes = minutesBetween(clock.out, clock.in);
  return minutes >= 0 ? minutes : undefined;
}

/** Hobbs readings are tenths of an hour: 1234.5 h is 12345. */
export function hobbsMinutes(start?: number, end?: number): number | undefined {
  if (start === undefined || end === undefined || end < start) return undefined;
  return (end - start) * 6;
}

function toVector({ lat, lon }: Place): [number, number, number] {
  return [
    Math.cos(lat * RAD) * Math.cos(lon * RAD),
    Math.cos(lat * RAD) * Math.sin(lon * RAD),
    Math.sin(lat * RAD),
  ];
}

/** The point a fraction `f` of the way along the great circle from `a` to `b`. */
export function alongGreatCircle(a: Place, b: Place, f: number): Place {
  const va = toVector(a);
  const vb = toVector(b);
  const dot = Math.min(1, Math.max(-1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  if (omega < 1e-9) return a;
  const sa = Math.sin((1 - f) * omega) / Math.sin(omega);
  const sb = Math.sin(f * omega) / Math.sin(omega);
  const x = sa * va[0] + sb * vb[0];
  const y = sa * va[1] + sb * vb[1];
  const z = sa * va[2] + sb * vb[2];
  return { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD };
}

/**
 * Minutes of night (14 CFR 1.1: between evening and morning civil twilight) between out and
 * in. On the ground before off the aircraft is at `from`, after on at `to`; between them it is
 * placed along the great circle by time. Without off and on, the whole block is treated as
 * airborne. Each minute is judged at its middle. Undefined without out and in (or off and on).
 */
export function nightMinutes(clock: Clock, from: Place, to: Place): number | undefined {
  const start = clock.out ?? clock.off;
  const end = clock.in ?? clock.on;
  if (!start || !end) return undefined;
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!(endMs >= startMs)) return undefined;
  const upMs = Date.parse(clock.off ?? start);
  const downMs = Date.parse(clock.on ?? end);
  const airborne = Math.max(0, downMs - upMs);
  let night = 0;
  const minutes = Math.round((endMs - startMs) / MINUTE);
  for (let i = 0; i < minutes; i++) {
    const t = startMs + (i + 0.5) * MINUTE;
    const where =
      t <= upMs
        ? from
        : t >= downMs
          ? to
          : alongGreatCircle(from, to, airborne === 0 ? 0 : (t - upMs) / airborne);
    if (isNight(t, where.lat, where.lon)) night++;
  }
  return night;
}

/**
 * Whether the takeoff and the landing count as night for 14 CFR 61.57(b) (an hour after
 * sunset to an hour before sunrise), at off and on, or out and in without them.
 */
export function nightTakeoffLanding(
  clock: Clock,
  from: Place,
  to: Place,
): { takeoff: boolean; landing: boolean } | undefined {
  const up = clock.off ?? clock.out;
  const down = clock.on ?? clock.in;
  if (!up || !down) return undefined;
  return {
    takeoff: isNightForLandings(Date.parse(up), from.lat, from.lon),
    landing: isNightForLandings(Date.parse(down), to.lat, to.lon),
  };
}

/** One takeoff and one full-stop landing, each by day or by night. */
export function pilotFlyingCounts(night: { takeoff: boolean; landing: boolean }) {
  return {
    dayTakeoffs: night.takeoff ? 0 : 1,
    nightTakeoffs: night.takeoff ? 1 : 0,
    landings: {
      dayFullStop: night.landing ? 0 : 1,
      nightFullStop: night.landing ? 1 : 0,
      dayTouchAndGo: 0,
      nightTouchAndGo: 0,
    },
  };
}

/** Over 50 NM in a straight line, the distance most ratings count cross-country by. */
export function isOver50Nm(from: Place, to: Place): boolean {
  return distanceNm(from, to) > 50;
}

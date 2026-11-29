import { describe, expect, it } from 'vitest';
import { distanceNm } from '../airports';
import {
  alongGreatCircle,
  blockMinutes,
  hobbsMinutes,
  isOver50Nm,
  nightMinutes,
  nightTakeoffLanding,
  pilotFlyingCounts,
} from './derive';

// Real coordinates, rounded.
const SLC = { lat: 40.79, lon: -111.98 };
const LAX = { lat: 33.94, lon: -118.41 };
const BOS = { lat: 42.36, lon: -71.01 };
const LHR = { lat: 51.47, lon: -0.46 };

describe('blockMinutes and hobbsMinutes', () => {
  it('measure the total', () => {
    expect(blockMinutes({ out: '2026-06-30T14:00Z', in: '2026-06-30T15:47Z' })).toBe(107);
    expect(blockMinutes({ out: '2026-06-30T23:30Z', in: '2026-07-01T00:20Z' })).toBe(50);
    expect(blockMinutes({ out: '2026-06-30T14:00Z' })).toBeUndefined();
    expect(blockMinutes({ out: '2026-06-30T15:00Z', in: '2026-06-30T14:00Z' })).toBeUndefined();
    expect(hobbsMinutes(12340, 12353)).toBe(78);
    expect(hobbsMinutes(12353, 12340)).toBeUndefined();
  });
});

describe('alongGreatCircle', () => {
  it('starts and ends at the airports and stays on the shortest path', () => {
    expect(alongGreatCircle(BOS, LHR, 0)).toMatchObject({ lat: expect.closeTo(BOS.lat, 6) });
    const end = alongGreatCircle(BOS, LHR, 1);
    expect(end.lat).toBeCloseTo(LHR.lat, 6);
    expect(end.lon).toBeCloseTo(LHR.lon, 6);
    const mid = alongGreatCircle(BOS, LHR, 0.5);
    // The great circle bows north of both airports.
    expect(mid.lat).toBeGreaterThan(LHR.lat);
    expect(distanceNm(BOS, mid)).toBeCloseTo(distanceNm(mid, LHR), 0);
  });
});

describe('nightMinutes', () => {
  it('is all day at midday and all night at midnight', () => {
    // Midday in Utah is about 19:00Z in summer.
    expect(nightMinutes({ out: '2026-06-30T18:00Z', in: '2026-06-30T19:30Z' }, SLC, LAX)).toBe(0);
    // Local midnight is about 07:00Z.
    expect(nightMinutes({ out: '2026-07-01T06:00Z', in: '2026-07-01T07:30Z' }, SLC, LAX)).toBe(90);
  });

  it('counts only the part after civil twilight on an evening leg', () => {
    // Civil twilight ends at LAX about 03:38Z on 30 June; the leg blocks in at 03:50Z.
    const clock = {
      out: '2026-07-01T02:00Z',
      off: '2026-07-01T02:15Z',
      on: '2026-07-01T03:40Z',
      in: '2026-07-01T03:50Z',
    };
    expect(nightMinutes(clock, SLC, LAX)).toBe(12);
  });

  it('needs both ends of the block', () => {
    expect(nightMinutes({ out: '2026-07-01T02:00Z' }, SLC, LAX)).toBeUndefined();
  });
});

describe('nightTakeoffLanding', () => {
  it('uses an hour after sunset, so dusk is still a day landing', () => {
    // 03:40Z at LAX: after civil twilight, but less than an hour after sunset.
    expect(
      nightTakeoffLanding({ off: '2026-07-01T02:15Z', on: '2026-07-01T03:40Z' }, SLC, LAX),
    ).toEqual({ takeoff: false, landing: false });
    expect(
      nightTakeoffLanding({ off: '2026-07-01T06:00Z', on: '2026-07-01T07:30Z' }, SLC, LAX),
    ).toEqual({ takeoff: true, landing: true });
    expect(nightTakeoffLanding({ off: '2026-07-01T06:00Z' }, SLC, LAX)).toBeUndefined();
  });

  it('falls back to out and in', () => {
    expect(
      nightTakeoffLanding({ out: '2026-07-01T06:00Z', in: '2026-07-01T07:30Z' }, SLC, LAX),
    ).toEqual({ takeoff: true, landing: true });
  });

  it('gives a PF leg one takeoff and one full-stop landing', () => {
    expect(pilotFlyingCounts({ takeoff: false, landing: true })).toEqual({
      dayTakeoffs: 1,
      nightTakeoffs: 0,
      landings: { dayFullStop: 0, nightFullStop: 1, dayTouchAndGo: 0, nightTouchAndGo: 0 },
    });
  });
});

describe('isOver50Nm', () => {
  it('measures straight-line distance', () => {
    expect(isOver50Nm(SLC, LAX)).toBe(true);
    expect(isOver50Nm(SLC, { lat: 40.9, lon: -111.9 })).toBe(false);
  });
});

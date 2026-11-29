import { describe, expect, it } from 'vitest';
import {
  dayOffset,
  instantAfterLocal,
  instantAtLocal,
  localDateOf,
  localMinutesOf,
  utcMinutesOf,
} from './zone';

const LA = 'America/Los_Angeles';
const hm = (h: number, m = 0) => h * 60 + m;

describe('local clock times', () => {
  it('reads the local and UTC clock of an instant', () => {
    // 18:38 PDT on 30 June is 01:38Z on 1 July.
    expect(localMinutesOf('2026-07-01T01:38Z', LA)).toBe(hm(18, 38));
    expect(utcMinutesOf('2026-07-01T01:38Z')).toBe(hm(1, 38));
    expect(localMinutesOf('2026-01-15T12:00Z', 'Asia/Tokyo')).toBe(hm(21));
  });

  it('turns a local clock time on a local date into the instant', () => {
    expect(instantAtLocal('2026-06-30', hm(18, 38), LA)).toBe('2026-07-01T01:38Z');
    expect(instantAtLocal('2026-01-15', hm(6, 5), LA)).toBe('2026-01-15T14:05Z');
    expect(instantAtLocal('2026-01-15', hm(21), 'Asia/Tokyo')).toBe('2026-01-15T12:00Z');
  });

  it('copes with the daylight-saving changes', () => {
    // 8 March 2026: 02:00 PST jumps to 03:00 PDT. 02:30 does not exist; read with PST.
    expect(instantAtLocal('2026-03-08', hm(2, 30), LA)).toBe('2026-03-08T10:30Z');
    expect(instantAtLocal('2026-03-08', hm(3, 30), LA)).toBe('2026-03-08T10:30Z');
    // 1 November 2026: 01:30 happens twice; the first (PDT) is taken.
    expect(instantAtLocal('2026-11-01', hm(1, 30), LA)).toBe('2026-11-01T08:30Z');
    expect(instantAtLocal('2026-11-01', hm(4), LA)).toBe('2026-11-01T12:00Z');
  });

  it('finds the next instant showing a local time, crossing midnight', () => {
    // Out at 23:10 local; in at 00:40 local is the next day.
    const out = instantAtLocal('2026-06-30', hm(23, 10), LA);
    const inn = instantAfterLocal(out, hm(0, 40), LA);
    expect(inn).toBe('2026-07-01T07:40Z');
    expect(localDateOf(inn, LA)).toBe('2026-07-01');
    expect(instantAfterLocal(out, hm(23, 10), LA)).toBe(out);
  });

  it('counts the days between dates for a +1 marker', () => {
    expect(dayOffset('2026-06-30', '2026-07-01')).toBe(1);
    expect(dayOffset('2026-07-01', '2026-06-30')).toBe(-1);
    expect(dayOffset('2026-12-31', '2026-12-31')).toBe(0);
  });
});

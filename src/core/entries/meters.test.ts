import { describe, expect, it } from 'vitest';
import { makeEntry } from '../validation/testing';
import { formatMeter, parseMeter, previousMeters } from './meters';

describe('meter readings', () => {
  it('read hours and tenths', () => {
    expect(parseMeter('1234.5')).toBe(12345);
    expect(parseMeter(' 87 ')).toBe(870);
    expect(parseMeter('87,3')).toBe(873);
    expect(parseMeter('')).toBeUndefined();
    expect(parseMeter('12.34')).toBeNull();
    expect(parseMeter('abc')).toBeNull();
    expect(formatMeter(12345)).toBe('1234.5');
    expect(formatMeter(870)).toBe('87.0');
  });

  it('offer the readings the last flight in the same aircraft ended on', () => {
    const entries = [
      makeEntry({ id: 'a', date: '2026-05-01', airframeId: 'af:N1', hobbsIn: 1000, tachIn: 800 }),
      makeEntry({ id: 'b', date: '2026-05-03', airframeId: 'af:N1', hobbsIn: 1012 }),
      makeEntry({ id: 'c', date: '2026-05-04', airframeId: 'af:N2', hobbsIn: 5000 }),
      makeEntry({ id: 'd', date: '2026-06-01', airframeId: 'af:N1', hobbsIn: 1100 }),
      makeEntry({
        id: 'gone',
        date: '2026-05-05',
        airframeId: 'af:N1',
        hobbsIn: 9999,
        deletedAt: '2026-05-06T00:00Z',
      }),
    ];
    expect(previousMeters(entries, 'af:N1', '2026-05-10')).toEqual({ hobbsIn: 1012 });
    expect(previousMeters(entries, 'af:N1', '2026-06-01', 'd')).toEqual({ hobbsIn: 1012 });
    expect(previousMeters(entries, 'af:N1', '2026-05-02')).toEqual({ hobbsIn: 1000, tachIn: 800 });
    expect(previousMeters(entries, 'af:N3', '2026-05-10')).toEqual({});
    expect(previousMeters(entries, undefined, '2026-05-10')).toEqual({});
  });
});

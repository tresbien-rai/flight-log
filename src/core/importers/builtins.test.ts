import { describe, expect, it } from 'vitest';
import { builtInsFromCustom } from './builtins';

describe('builtInsFromCustom', () => {
  it('moves passenger count, the flag and the marks into built-in fields', () => {
    const out = builtInsFromCustom({
      passengerCount: 2,
      flag: true,
      ipc: true,
      picCheck: true,
      checkride: false,
      other: 'x',
    });
    expect(out.fields).toEqual({ passengerCount: 2, flagged: true, marks: ['ipc', 'pic-check'] });
    expect(out.custom).toEqual({ other: 'x' });
    expect(out.problems).toEqual([]);
  });

  it('drops a zero count and false toggles', () => {
    const out = builtInsFromCustom({ passengerCount: 0, flag: false, flightReview: false });
    expect(out.fields).toEqual({});
    expect(out.custom).toEqual({});
  });

  it('keeps a value it cannot read in custom, and says so', () => {
    const out = builtInsFromCustom({ passengerCount: -1, flag: 'maybe' });
    expect(out.fields).toEqual({});
    expect(out.custom).toEqual({ passengerCount: -1, flag: 'maybe' });
    expect(out.problems).toEqual([
      'Passenger count "-1" is not a whole number, so it is kept as it was.',
      'Flag "maybe" is not a yes or no, so it is kept as it was.',
    ]);
  });

  it('leaves custom as it is when none of the fields is there', () => {
    const custom = { a: 1 };
    const out = builtInsFromCustom(custom);
    expect(out.custom).toEqual(custom);
    expect(out.custom).not.toBe(custom);
  });
});

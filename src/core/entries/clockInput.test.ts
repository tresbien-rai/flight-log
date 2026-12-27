import { describe, expect, it } from 'vitest';
import { clockInputsOf, clockText, clockView, parseClockText, resolveClock } from './clockInput';

const SLC = 'America/Denver';
const LAX = 'America/Los_Angeles';

describe('parseClockText', () => {
  it('reads four digits, a colon, or three digits', () => {
    expect(parseClockText('1514')).toBe(914);
    expect(parseClockText('15:14')).toBe(914);
    expect(parseClockText('514')).toBe(314);
    expect(parseClockText(' 0005 ')).toBe(5);
    expect(parseClockText('')).toBeUndefined();
    for (const bad of ['2460', '1575', '15', 'abc', '12345'])
      expect(parseClockText(bad)).toBeNull();
    expect(clockText(914)).toBe('15:14');
  });
});

describe('resolveClock', () => {
  it('places UTC times on the logbook date at departure, then each after the one before', () => {
    // 30 June, out 18:30 MDT = 00:30Z on 1 July; in crosses no midnight in UTC.
    const { clock, errors } = resolveClock(
      '2026-06-30',
      { out: '0030', off: '0042', on: '0208', in: '0215' },
      'utc',
      { from: SLC, to: LAX },
    );
    expect(errors).toEqual({});
    expect(clock).toEqual({
      out: '2026-07-01T00:30Z',
      off: '2026-07-01T00:42Z',
      on: '2026-07-01T02:08Z',
      in: '2026-07-01T02:15Z',
    });
  });

  it('names a time typed before the one it follows, instead of reading it as the next day', () => {
    const errorsOf = (inputs: Parameters<typeof resolveClock>[1]) =>
      resolveClock('2026-12-26', inputs, 'utc', { from: SLC, to: LAX }).errors;
    expect(errorsOf({ out: '2014', off: '2003', on: '2122', in: '2128' })).toEqual({
      off: 'Off is earlier than Out. Check both times.',
    });
    expect(errorsOf({ out: '2014', off: '2130', on: '2122', in: '2128' })).toEqual({
      on: 'On is earlier than Off. Check both times.',
    });
    expect(errorsOf({ out: '2014', in: '2003' })).toEqual({
      in: 'In is earlier than Out. Check both times.',
    });
    // Across midnight, a long ground delay and an ultra-long flight are all possible.
    expect(errorsOf({ out: '2350', off: '0005', on: '0640', in: '0650' })).toEqual({});
    expect(errorsOf({ out: '1400', off: '1900', on: '2030', in: '2040' })).toEqual({});
    expect(errorsOf({ out: '0000', off: '0020', on: '1850', in: '1900' })).toEqual({});
  });

  it('carries over midnight without a date', () => {
    const { clock } = resolveClock('2026-06-30', { out: '2350', in: '0105' }, 'utc', { from: SLC });
    expect(clock).toEqual({ out: '2026-06-30T23:50Z', in: '2026-07-01T01:05Z' });
  });

  it('reads local times at departure for out and off, and at arrival for on and in', () => {
    // 18:30 MDT out of SLC; 19:15 PDT into LAX.
    const { clock } = resolveClock(
      '2026-06-30',
      { out: '1830', off: '1842', on: '1908', in: '1915' },
      'local',
      { from: SLC, to: LAX },
    );
    expect(clock).toEqual({
      out: '2026-07-01T00:30Z',
      off: '2026-07-01T00:42Z',
      on: '2026-07-01T02:08Z',
      in: '2026-07-01T02:15Z',
    });
  });

  it('starts from off when there is no out', () => {
    const { clock } = resolveClock('2026-06-30', { off: '1900', on: '2030' }, 'utc', { from: SLC });
    expect(clock).toEqual({ off: '2026-06-30T19:00Z', on: '2026-06-30T20:30Z' });
  });

  it('says which time it cannot read, and keeps the others', () => {
    const { clock, errors } = resolveClock('2026-06-30', { out: '1900', in: '25:00' }, 'utc', {
      from: SLC,
    });
    expect(clock).toEqual({ out: '2026-06-30T19:00Z' });
    expect(Object.keys(errors)).toEqual(['in']);
  });

  it('needs a known airport for local times', () => {
    const { errors } = resolveClock('2026-06-30', { out: '1900' }, 'local', {});
    expect(errors.out).toMatch(/known airport/);
  });
});

describe('clockView', () => {
  it('shows both clocks with day markers against the logbook date', () => {
    expect(clockView('2026-07-01T02:15Z', '2026-06-30', LAX)).toEqual({
      utc: '02:15',
      utcDay: 1,
      local: '19:15',
      localDay: 0,
    });
    expect(clockView('2026-07-01T07:40Z', '2026-06-30', LAX)).toMatchObject({
      local: '00:40',
      localDay: 1,
    });
    expect(clockView('2026-06-30T19:00Z', '2026-06-30', undefined)).toEqual({
      utc: '19:00',
      utcDay: 0,
    });
  });
});

describe('clockInputsOf', () => {
  it('turns stored instants back into what would be typed', () => {
    const clock = { out: '2026-07-01T00:30Z', in: '2026-07-01T02:15Z' };
    expect(clockInputsOf(clock, 'utc', { from: SLC, to: LAX })).toEqual({
      out: '0030',
      in: '0215',
    });
    expect(clockInputsOf(clock, 'local', { from: SLC, to: LAX })).toEqual({
      out: '1830',
      in: '1915',
    });
    const round = resolveClock(
      '2026-06-30',
      clockInputsOf(clock, 'local', { from: SLC, to: LAX }),
      'local',
      {
        from: SLC,
        to: LAX,
      },
    );
    expect(round.clock).toEqual(clock);
  });
});

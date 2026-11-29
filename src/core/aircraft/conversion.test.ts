import { describe, expect, it } from 'vitest';
import { valueOn, type Airframe } from '../model';
import { typeChangeOn } from './conversion';

const tail: Airframe = {
  id: 'af:N700SK',
  registrations: [{ value: 'N700SK' }],
  configurations: [{ value: 'CRJ-700' }],
};

describe('typeChangeOn', () => {
  it('is nothing when the tail already has that type on the date', () => {
    expect(typeChangeOn(tail, '2026-12-01', 'CRJ-700')).toBeUndefined();
  });

  it('records a conversion from the date of the first flight in the new type', () => {
    const change = typeChangeOn(tail, '2026-12-01', 'CRJ-550');
    expect(change?.before).toBe('CRJ-700');
    expect(change?.after).toBe('CRJ-550');
    const configurations = change?.configurations ?? [];
    expect(valueOn(configurations, '2026-11-30')).toBe('CRJ-700');
    expect(valueOn(configurations, '2026-12-01')).toBe('CRJ-550');
    expect(valueOn(configurations, '2030-01-01')).toBe('CRJ-550');
  });

  it('leaves a known conversion alone', () => {
    const converted = {
      ...tail,
      configurations: typeChangeOn(tail, '2026-06-01', 'CRJ-550')!.configurations,
    };
    expect(typeChangeOn(converted, '2026-12-01', 'CRJ-550')).toBeUndefined();
    expect(typeChangeOn(converted, '2026-05-01', 'CRJ-700')).toBeUndefined();
  });
});

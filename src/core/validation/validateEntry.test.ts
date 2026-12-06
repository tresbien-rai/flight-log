import { describe, expect, it } from 'vitest';
import { validate, validateEntry } from './engine';
import { lookup, makeEntry, makeLogbook } from './testing';

const timed = (id: string, out: string, inn: string) =>
  makeEntry({ id, out, in: inn, durations: { total: 60, pic: 60 } });

describe('validateEntry', () => {
  it('finds nothing for a clean entry', () => {
    expect(validateEntry(makeEntry({ id: 'new' }), makeLogbook(), { airports: lookup })).toEqual(
      [],
    );
  });

  it('runs entry rules on the entry', () => {
    const entry = makeEntry({ id: 'new', durations: { total: 60, night: 90 } });
    const found = validateEntry(entry, makeLogbook(), { airports: lookup });
    expect(found.map((f) => [f.ruleId, f.severity])).toContainEqual([
      'component-exceeds-total',
      'error',
    ]);
    expect(found.every((f) => f.entryIds.includes('new'))).toBe(true);
  });

  it('runs logbook rules against the rest of the book', () => {
    const earlier = timed('old', '2025-06-22T10:00Z', '2025-06-22T11:00Z');
    const entry = timed('new', '2025-06-22T10:30Z', '2025-06-22T11:30Z');
    const found = validateEntry(entry, makeLogbook({ entries: [earlier] }), { airports: lookup });
    expect(found.find((f) => f.ruleId === 'overlapping-times')).toMatchObject({
      severity: 'error',
      entryIds: ['old', 'new'],
    });
  });

  it('ignores problems in the book that do not concern the entry', () => {
    const a = timed('a', '2025-06-20T10:00Z', '2025-06-20T11:00Z');
    const b = timed('b', '2025-06-20T10:30Z', '2025-06-20T11:30Z');
    const bad = makeEntry({ id: 'bad', date: '2025-06-01', durations: { total: 60, night: 90 } });
    const book = makeLogbook({ entries: [a, b, bad] });
    expect(validate(book, { airports: lookup }).length).toBeGreaterThan(0);
    expect(validateEntry(makeEntry({ id: 'new' }), book, { airports: lookup })).toEqual([]);
  });

  it('replaces an entry with the same id rather than comparing it with itself', () => {
    const stored = timed('e', '2025-06-22T10:00Z', '2025-06-22T11:00Z');
    const edited = { ...stored, remarks: 'changed' };
    const found = validateEntry(edited, makeLogbook({ entries: [stored] }), { airports: lookup });
    expect(found).toEqual([]);
  });

  it('honours disabled rules and acknowledgements', () => {
    const entry = makeEntry({ id: 'new', durations: { total: 60, night: 90 } });
    expect(
      validateEntry(entry, makeLogbook(), {
        airports: lookup,
        disabled: ['component-exceeds-total'],
      }).some((f) => f.ruleId === 'component-exceeds-total'),
    ).toBe(false);
    const acknowledged = { ...entry, acknowledged: ['component-exceeds-total'] };
    expect(
      validateEntry(acknowledged, makeLogbook(), { airports: lookup }).some(
        (f) => f.ruleId === 'component-exceeds-total',
      ),
    ).toBe(false);
  });

  it('finds nothing for a deleted entry', () => {
    const entry = makeEntry({
      id: 'new',
      deletedAt: '2025-06-23T00:00Z',
      durations: { night: 90 },
    });
    expect(validateEntry(entry, makeLogbook(), { airports: lookup })).toEqual([]);
  });
});

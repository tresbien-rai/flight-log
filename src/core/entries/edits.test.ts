import { describe, expect, it } from 'vitest';
import { makeEntry, makeLogbook } from '../validation/testing';
import { applyEntryEdit, applyEntryEdits, completeEntryEdits, editBetween } from './edits';

const AT = '2026-11-29T22:00Z';

describe('editBetween', () => {
  const original = makeEntry({
    remarks: 'Imported.',
    source: { kind: 'import', batchId: 'logten' },
  });

  it('keeps only what changed, and null for what was cleared', () => {
    const changed = {
      ...original,
      durations: { ...original.durations, night: 12 },
      flightNumber: 'SKW5123',
      updatedAt: 'later',
    };
    delete (changed as { remarks?: string }).remarks;
    expect(editBetween(original, changed, AT)).toEqual({
      changes: { durations: changed.durations, flightNumber: 'SKW5123', remarks: null },
      editedAt: AT,
    });
  });

  it('is nothing when nothing changed, and never touches id, source or creation', () => {
    expect(editBetween(original, { ...original }, AT)).toBeUndefined();
    expect(
      editBetween(
        original,
        { ...original, id: 'x', source: { kind: 'manual' }, createdAt: 'x' },
        AT,
      ),
    ).toBeUndefined();
  });

  it('turns the original into the changed entry when applied', () => {
    const changed = { ...original, to: 'KCCC', remarks: undefined, deletedAt: AT };
    const edit = editBetween(original, changed, AT);
    if (!edit) throw new Error('no edit');
    const applied = applyEntryEdit(original, edit);
    expect(applied).toEqual({ ...changed, remarks: undefined, updatedAt: AT });
    expect('remarks' in applied).toBe(false);
  });
});

describe('applyEntryEdits', () => {
  const book = makeLogbook({
    entries: [makeEntry({ id: 'a' }), makeEntry({ id: 'b', remarks: 'keep' })],
  });

  it('applies corrections by id and reports those with no entry', () => {
    const { logbook, unmatched } = applyEntryEdits(book, {
      b: { changes: { remarks: 'fixed' }, editedAt: AT },
      gone: { changes: { remarks: 'x' }, editedAt: AT },
    });
    expect(logbook.entries.map((e) => e.remarks)).toEqual([undefined, 'fixed']);
    expect(logbook.entries[0]).toBe(book.entries[0]);
    expect(unmatched).toEqual(['gone']);
  });

  it('returns the same book when nothing applies', () => {
    expect(applyEntryEdits(book, {}).logbook).toBe(book);
  });

  it('reads corrections from storage', () => {
    expect(
      completeEntryEdits({
        a: { changes: { remarks: 'x' }, editedAt: AT },
        b: { changes: 'nonsense' },
        c: 3,
      }),
    ).toEqual({ a: { changes: { remarks: 'x' }, editedAt: AT } });
    expect(completeEntryEdits(undefined)).toEqual({});
  });
});

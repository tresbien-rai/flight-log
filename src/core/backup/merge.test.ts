import { describe, expect, it } from 'vitest';
import { NO_EDITS } from '../aircraft';
import type { Entry } from '../model';
import { makeEntry, makeLogbook } from '../validation/testing';
import { toBackup } from './backup';
import { mergeBackups } from './merge';
import { backupFingerprint } from './sync';
import type { Backup, BackupContents } from './types';

const AT = '2026-12-11T12:00:00Z';

function backup(parts: Partial<BackupContents> & { entries?: Entry[] } = {}): Backup {
  const { entries, ...rest } = parts;
  const contents: BackupContents = {
    sources: [],
    decisions: [],
    aircraftEdits: NO_EDITS,
    entryEdits: {},
    documents: {},
    settings: {},
    ...rest,
  };
  if (entries) {
    contents.main = {
      logbook: makeLogbook({ entries, airframes: [], aircraftTypes: [], people: [] }),
      updatedAt: '2026-12-01T00:00:00Z',
      issues: [],
      notes: [],
    };
  }
  return toBackup(contents, '2026-12-10T00:00:00Z');
}

const typed = (id: string, updatedAt: string, extra: Partial<Entry> = {}) =>
  makeEntry({ id, updatedAt, createdAt: updatedAt, source: { kind: 'manual' }, ...extra });

const ids = (b: Backup) => b.main?.logbook.entries.map((e) => e.id);

describe('mergeBackups', () => {
  const one = typed('m-1', '2026-12-01T10:00:00Z');
  const two = typed('m-2', '2026-12-02T10:00:00Z');
  const base = backup({ entries: [one] });

  it('takes what each device added', () => {
    const local = backup({ entries: [one, two] });
    const three = typed('m-3', '2026-12-03T10:00:00Z');
    const remote = backup({ entries: [one, three] });
    const result = mergeBackups(base, local, remote, AT);
    expect(ids(result.merged)).toEqual(['m-1', 'm-2', 'm-3']);
    expect(result).toMatchObject({ fromRemote: 1, fromLocal: 1, conflicts: [] });
    expect(result.merged.createdAt).toBe(AT);
  });

  it('takes an edit or a deletion made on one device only', () => {
    const edited = { ...one, remarks: 'Edited on the iPad', updatedAt: '2026-12-05T00:00:00Z' };
    expect(
      mergeBackups(base, backup({ entries: [one] }), backup({ entries: [edited] }), AT).merged.main
        ?.logbook.entries[0]?.remarks,
    ).toBe('Edited on the iPad');
    // Removed outright on this device (a rebuilt logbook drops it): gone from the merge too.
    expect(ids(mergeBackups(base, backup({ entries: [] }), base, AT).merged)).toEqual([]);
  });

  it('keeps the newer of two edits to the same entry, and says so', () => {
    const older = { ...one, remarks: 'here', updatedAt: '2026-12-05T00:00:00Z' };
    const newer = { ...one, remarks: 'there', updatedAt: '2026-12-06T00:00:00Z' };
    const result = mergeBackups(
      base,
      backup({ entries: [older] }),
      backup({ entries: [newer] }),
      AT,
    );
    expect(result.merged.main?.logbook.entries[0]?.remarks).toBe('there');
    expect(result.conflicts).toEqual([
      { part: 'entry', key: 'm-1', kept: 'Drive', reason: 'newer' },
    ]);
  });

  it('counts a deletion by its time, so a later deletion wins over an earlier edit', () => {
    const edited = { ...one, remarks: 'x', updatedAt: '2026-12-05T00:00:00Z' };
    const deleted = { ...one, deletedAt: '2026-12-06T00:00:00Z' };
    const result = mergeBackups(
      base,
      backup({ entries: [edited] }),
      backup({ entries: [deleted] }),
      AT,
    );
    expect(result.merged.main?.logbook.entries[0]?.deletedAt).toBe('2026-12-06T00:00:00Z');
  });

  it('keeps an edit over a removal of the same record', () => {
    const edited = { ...one, remarks: 'kept', updatedAt: '2026-12-05T00:00:00Z' };
    const result = mergeBackups(base, backup({ entries: [] }), backup({ entries: [edited] }), AT);
    expect(ids(result.merged)).toEqual(['m-1']);
    expect(result.conflicts[0]).toMatchObject({
      kept: 'Drive',
      reason: 'kept the edit over the deletion',
    });
  });

  it("keeps this device's version of a record without a time stamp that both changed", () => {
    const base2 = backup({ documents: { pilot: { name: 'Sam Sample' } } });
    const local = backup({ documents: { pilot: { name: 'Sam Q. Sample' } } });
    const remote = backup({ documents: { pilot: { name: 'S. Sample' } } });
    const result = mergeBackups(base2, local, remote, AT);
    expect(result.merged.documents).toEqual({ pilot: { name: 'Sam Q. Sample' } });
    expect(result.conflicts).toEqual([
      { part: 'document', key: 'pilot', kept: 'this device', reason: 'this device' },
    ]);
  });

  it('merges decisions by key and keeps the later of two', () => {
    const early = {
      kind: 'rule',
      entry: 'r1',
      rule: '121',
      decidedAt: '2026-12-01T00:00:00Z',
    } as const;
    const late = { ...early, rule: '91', decidedAt: '2026-12-02T00:00:00Z' } as const;
    const other = {
      kind: 'rule',
      entry: 'r2',
      rule: '91',
      decidedAt: '2026-12-01T00:00:00Z',
    } as const;
    const result = mergeBackups(
      backup(),
      backup({ decisions: [late] }),
      backup({ decisions: [early, other] }),
      AT,
    );
    expect(result.merged.decisions).toEqual([late, other]);
  });

  it('takes the newer export file of the same app', () => {
    const file = (importedAt: string) => ({
      source: 'logten' as const,
      fileName: `${importedAt}.txt`,
      text: importedAt,
      importedAt,
    });
    const result = mergeBackups(
      backup({ sources: [file('2026-12-01T00:00:00Z')] }),
      backup({ sources: [file('2026-12-03T00:00:00Z')] }),
      backup({ sources: [file('2026-12-02T00:00:00Z')] }),
      AT,
    );
    expect(result.merged.sources.map((s) => s.importedAt)).toEqual(['2026-12-03T00:00:00Z']);
  });

  it('merges aircraft edits and corrections record by record', () => {
    const local = backup({
      aircraftEdits: { ...NO_EDITS, types: { C172: { make: 'Cessna' } } },
      entryEdits: { 'lt:1': { changes: { remarks: 'a' }, editedAt: '2026-12-02T00:00:00Z' } },
    });
    const remote = backup({
      aircraftEdits: { ...NO_EDITS, types: { PA28: { make: 'Piper' } } },
      entryEdits: { 'lt:2': { changes: { remarks: 'b' }, editedAt: '2026-12-02T00:00:00Z' } },
    });
    const merged = mergeBackups(backup(), local, remote, AT).merged;
    expect(Object.keys(merged.aircraftEdits.types)).toEqual(['C172', 'PA28']);
    expect(Object.keys(merged.entryEdits)).toEqual(['lt:1', 'lt:2']);
  });

  it('gives back this device as it is when Drive brings nothing new', () => {
    const local = backup({ entries: [one, two], settings: { 'app.nameOrder': 'family-first' } });
    const result = mergeBackups(base, local, base, AT);
    expect(backupFingerprint(result.merged)).toBe(backupFingerprint(local));
    expect(result.fromRemote).toBe(0);
  });

  it('without a base, keeps everything either side has', () => {
    const local = backup({ entries: [one] });
    const remote = backup({ entries: [two] });
    expect(ids(mergeBackups(undefined, local, remote, AT).merged)).toEqual(['m-1', 'm-2']);
  });

  it('takes the build details of the logbook built last', () => {
    const local = backup({ entries: [one] });
    const remote = backup({ entries: [one] });
    remote.main = {
      ...remote.main!,
      updatedAt: '2026-12-09T00:00:00Z',
      notes: [{ code: 'x', message: 'rebuilt' }],
    };
    const merged = mergeBackups(base, local, remote, AT).merged;
    expect(merged.main?.updatedAt).toBe('2026-12-09T00:00:00Z');
    expect(merged.main?.notes).toEqual([{ code: 'x', message: 'rebuilt' }]);
  });
});

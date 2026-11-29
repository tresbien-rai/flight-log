import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NO_EDITS } from '../aircraft';
import { parseBackup } from './backup';
import {
  backupFingerprint,
  backupShape,
  backupsToPrune,
  bulkBackupName,
  dailyBackupName,
  isBulkChange,
  isEmptyBackup,
  planSync,
  type SyncMemory,
} from './sync';
import type { Backup } from './types';

function sample(): Backup {
  const parsed = parseBackup(readFileSync('fixtures/backup/v2.json', 'utf8'));
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.backup;
}

const EMPTY: Backup = {
  format: 'flight-log-backup',
  version: 2,
  createdAt: '2026-11-29T10:00:00Z',
  sources: [],
  decisions: [],
  aircraftEdits: NO_EDITS,
  entryEdits: {},
  documents: {},
  settings: {},
};

const REMOTE = { modifiedTime: '2026-11-28T09:15:00.000Z' };

/** What a device remembers right after syncing `backup`, which Drive stamped REMOTE. */
const syncedAs = (backup: Backup): SyncMemory => ({
  remoteModified: REMOTE.modifiedTime,
  fingerprint: backupFingerprint(backup),
  shape: backupShape(backup),
  lastSyncedAt: REMOTE.modifiedTime,
});

describe('backupFingerprint', () => {
  it('ignores when the backup was made, and nothing else', () => {
    const one = sample();
    expect(backupFingerprint({ ...one, createdAt: 'later' })).toBe(backupFingerprint(one));
    expect(backupFingerprint({ ...one, settings: { 'app.nameOrder': 'family-first' } })).not.toBe(
      backupFingerprint(one),
    );
  });
});

describe('isBulkChange', () => {
  const shape = backupShape(sample());
  it('is an import, a rebuilt logbook or decisions removed', () => {
    expect(isBulkChange(shape, shape)).toBe(false);
    expect(isBulkChange(undefined, shape)).toBe(false);
    expect(isBulkChange(shape, { ...shape, sources: ['logten@later'] })).toBe(true);
    expect(isBulkChange(shape, { ...shape, mainBuiltAt: 'later' })).toBe(true);
    expect(isBulkChange(shape, { ...shape, decisions: shape.decisions - 1 })).toBe(true);
    expect(isBulkChange(shape, { ...shape, decisions: shape.decisions + 5 })).toBe(false);
  });
});

describe('isEmptyBackup', () => {
  it('is true only when nothing was made on the device', () => {
    expect(isEmptyBackup(EMPTY)).toBe(true);
    expect(isEmptyBackup(sample())).toBe(false);
    expect(isEmptyBackup({ ...EMPTY, documents: { pilot: {} } })).toBe(false);
    expect(
      isEmptyBackup({ ...EMPTY, entryEdits: { e1: { changes: { remarks: 'x' }, editedAt: 't' } } }),
    ).toBe(false);
    expect(
      isEmptyBackup({ ...EMPTY, aircraftEdits: { ...NO_EDITS, types: { C172: { notes: 'x' } } } }),
    ).toBe(false);
    // Display settings alone are not work worth protecting.
    expect(isEmptyBackup({ ...EMPTY, settings: { 'app.nameOrder': 'given-first' } })).toBe(true);
  });
});

describe('backup names', () => {
  it('names the day, or the minute for a bulk change, in UTC', () => {
    expect(dailyBackupName('2026-11-28T23:59:30.000Z')).toBe('logbook-2026-11-28.json');
    expect(bulkBackupName('2026-11-28T09:05:30.000Z')).toBe('logbook-2026-11-28-0905.json');
  });
});

describe('planSync', () => {
  const none = new Set<string>();

  it('uploads the first time, with nothing to copy', () => {
    expect(planSync({ local: sample(), backupNames: none, memory: {} })).toEqual({
      action: 'upload',
    });
  });

  it('does nothing for an empty device and an empty Drive', () => {
    expect(planSync({ local: EMPTY, backupNames: none, memory: {} })).toEqual({
      action: 'nothing',
    });
  });

  it('does nothing when nothing changed since the last sync', () => {
    const local = sample();
    expect(
      planSync({
        local: { ...local, createdAt: 'later' },
        remote: REMOTE,
        backupNames: none,
        memory: syncedAs(local),
      }),
    ).toEqual({ action: 'nothing' });
  });

  it('keeps one copy a day of what it replaces', () => {
    const before = sample();
    const after = { ...before, settings: { 'app.nameOrder': 'family-first' } };
    const memory = syncedAs(before);
    expect(planSync({ local: after, remote: REMOTE, backupNames: none, memory })).toEqual({
      action: 'upload',
      backupFirst: 'logbook-2026-11-28.json',
    });
    expect(
      planSync({
        local: after,
        remote: REMOTE,
        backupNames: new Set(['logbook-2026-11-28.json']),
        memory,
      }),
    ).toEqual({ action: 'upload' });
  });

  it('always keeps a copy before an import or a rebuilt logbook', () => {
    const before = sample();
    const after: Backup = {
      ...before,
      sources: before.sources.map((s) => ({ ...s, importedAt: '2026-11-29T08:00:00Z' })),
    };
    expect(
      planSync({
        local: after,
        remote: REMOTE,
        backupNames: new Set(['logbook-2026-11-28.json']),
        memory: syncedAs(before),
      }),
    ).toEqual({ action: 'upload', backupFirst: 'logbook-2026-11-28-0915.json' });
  });

  it('offers a restore on a new device when Drive has a logbook', () => {
    expect(planSync({ local: EMPTY, remote: REMOTE, backupNames: none, memory: {} })).toEqual({
      action: 'offer-restore',
    });
  });

  it('never overwrites a logbook it has not seen', () => {
    const local = sample();
    expect(planSync({ local, remote: REMOTE, backupNames: none, memory: {} })).toEqual({
      action: 'conflict',
    });
    expect(
      planSync({
        local,
        remote: { modifiedTime: '2026-11-29T07:00:00.000Z' },
        backupNames: none,
        memory: syncedAs(local),
      }),
    ).toEqual({ action: 'conflict' });
  });
});

describe('backupsToPrune', () => {
  it('keeps the last 60 days and the first copy of each older month', () => {
    const names = [
      'logbook-2026-11-28.json',
      'logbook-2026-10-01.json',
      'logbook-2026-10-01-0915.json',
      'logbook-2026-08-03-1400.json',
      'logbook-2026-08-03.json',
      'logbook-2026-08-20.json',
      'logbook-2026-07-31.json',
      'notes.txt',
      'logbook-copy.json',
    ];
    expect(backupsToPrune(names, '2026-11-29').sort()).toEqual([
      'logbook-2026-08-03-1400.json',
      'logbook-2026-08-20.json',
    ]);
  });

  it('prunes nothing while everything is recent', () => {
    expect(
      backupsToPrune(['logbook-2026-11-01.json', 'logbook-2026-11-02.json'], '2026-11-29'),
    ).toEqual([]);
  });
});

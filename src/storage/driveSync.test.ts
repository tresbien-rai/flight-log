import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { parseBackup } from '@core/backup';
import { FlightLogDb } from './db';
import { createDexieStore } from './dexieStore';
import { createMemoryDrive } from './drive';
import {
  loadSyncMemory,
  readDriveCopy,
  replaceDriveCopy,
  restoreFromDrive,
  syncWithDrive,
} from './driveSync';
import { importFile } from './importFile';

let counter = 0;
const dbs: FlightLogDb[] = [];
function freshStore() {
  const db = new FlightLogDb(`drive-sync-test-${Date.now()}-${counter++}`);
  dbs.push(db);
  return createDexieStore(db);
}
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const logten = { name: 'logten.txt', text: readFileSync('fixtures/pair/logten.txt', 'utf8') };
const foreflight = {
  name: 'foreflight.csv',
  text: readFileSync('fixtures/pair/foreflight.csv', 'utf8'),
};

/** A clock that moves on a minute per call, so Drive's stamps differ. */
function clock(start = '2026-11-28T09:00:00.000Z') {
  let t = Date.parse(start);
  return () => {
    const iso = new Date(t).toISOString();
    t += 60_000;
    return iso;
  };
}

async function deviceWithLogten(now: () => string) {
  const store = freshStore();
  await importFile(store, logten, { now });
  return store;
}

const fileNames = (drive: ReturnType<typeof createMemoryDrive>) =>
  [...drive.files.keys()].map((key) =>
    key.replace(/^folder-\d+\//, '').replace(/folder-\d+\//, ''),
  );

describe('syncWithDrive', () => {
  it('does nothing for an empty device and an empty Drive', async () => {
    const now = clock();
    expect(await syncWithDrive(freshStore(), createMemoryDrive(now), { now })).toEqual({
      kind: 'empty',
    });
  });

  it('uploads the logbook, then finds nothing new', async () => {
    const now = clock();
    const drive = createMemoryDrive(now);
    const store = await deviceWithLogten(now);
    const first = await syncWithDrive(store, drive, { now });
    expect(first.kind).toBe('uploaded');
    expect(fileNames(drive)).toEqual(['logbook.json']);
    const uploaded = parseBackup([...drive.files.values()][0]!.text);
    expect(uploaded.ok && uploaded.backup.sources[0]?.fileName).toBe('logten.txt');
    expect((await loadSyncMemory(store)).lastSyncedAt).toBeDefined();

    expect((await syncWithDrive(store, drive, { now })).kind).toBe('unchanged');
    expect(drive.files.size).toBe(1);
  });

  it('keeps one copy a day of what it replaces, and one before an import', async () => {
    const now = clock();
    const drive = createMemoryDrive(now);
    const store = await deviceWithLogten(now);
    await syncWithDrive(store, drive, { now });

    await store.saveProfileDoc('pilot', {
      name: 'Pat Example',
      certificates: [],
      medical: { class: '' },
    });
    // Profile documents do not announce themselves; the sync still sees them.
    const second = await syncWithDrive(store, drive, { now });
    expect(second).toMatchObject({ kind: 'uploaded', keptCopy: 'logbook-2026-11-28.json' });

    await store.setSetting('app.nameOrder', 'given-first');
    const third = await syncWithDrive(store, drive, { now });
    expect(third).toEqual({ kind: 'uploaded', at: expect.any(String) });

    await importFile(store, foreflight, { now });
    const fourth = await syncWithDrive(store, drive, { now });
    expect(fourth).toMatchObject({
      kind: 'uploaded',
      keptCopy: expect.stringMatching(/^logbook-2026-11-28-\d{4}\.json$/),
    });
    expect(fileNames(drive).sort()).toEqual(
      [
        'logbook.json',
        fourth.kind === 'uploaded' ? fourth.keptCopy : '',
        'logbook-2026-11-28.json',
      ].sort(),
    );
  });

  it('does not overwrite a logbook another device wrote, and offers it to an empty device', async () => {
    const now = clock();
    const drive = createMemoryDrive(now);
    const first = await deviceWithLogten(now);
    await syncWithDrive(first, drive, { now });

    const empty = freshStore();
    expect((await syncWithDrive(empty, drive, { now })).kind).toBe('offer-restore');

    const other = freshStore();
    await importFile(other, foreflight, { now });
    expect((await syncWithDrive(other, drive, { now })).kind).toBe('conflict');
    const still = parseBackup([...drive.files.values()][0]!.text);
    expect(still.ok && still.backup.sources.map((s) => s.source)).toEqual(['logten']);
  });

  it('replaces Drive’s copy when the pilot keeps this device’s data, keeping the old one', async () => {
    const now = clock();
    const drive = createMemoryDrive(now);
    await syncWithDrive(await deviceWithLogten(now), drive, { now });
    const other = freshStore();
    await importFile(other, foreflight, { now });
    const outcome = await replaceDriveCopy(other, drive, { now });
    expect(outcome).toMatchObject({
      kind: 'uploaded',
      keptCopy: expect.stringMatching(/-\d{4}\.json$/),
    });
    const copy = await readDriveCopy(drive);
    expect(copy?.backup.sources.map((s) => s.source)).toEqual(['foreflight']);
    expect((await syncWithDrive(other, drive, { now })).kind).toBe('unchanged');
  });

  it('restores a new device from Drive, which then counts as synced', async () => {
    const now = clock();
    const drive = createMemoryDrive(now);
    const first = await deviceWithLogten(now);
    await first.putDecisions([
      { kind: 'bulk', pattern: 'rounding', choice: 'a', decidedAt: now() },
    ]);
    await syncWithDrive(first, drive, { now });

    const fresh = freshStore();
    const copy = await readDriveCopy(drive);
    if (!copy) throw new Error('nothing on Drive');
    const outcome = await restoreFromDrive(fresh, copy, { now });
    expect(outcome.books.map((b) => b.book)).toEqual(['logten']);
    expect(await fresh.listDecisions()).toHaveLength(1);
    expect((await syncWithDrive(fresh, drive, { now })).kind).toBe('unchanged');
  });

  it('refuses a damaged logbook on Drive', async () => {
    const now = clock();
    const drive = createMemoryDrive(now);
    const folder = await drive.ensureFolder();
    await drive.putFile(folder, 'logbook.json', 'not json');
    await expect(readDriveCopy(drive)).rejects.toThrow(/cannot be read/);
  });
});

describe('pruning dated copies', () => {
  it('moves old copies to the trash after an upload that keeps one', async () => {
    const now = clock('2026-11-28T09:00:00.000Z');
    const drive = createMemoryDrive(now);
    const store = await deviceWithLogten(now);
    await syncWithDrive(store, drive, { now });
    const backups = await drive.ensureSubfolder(await drive.ensureFolder(), 'backups');
    for (const name of [
      'logbook-2026-08-03.json',
      'logbook-2026-08-20.json',
      'logbook-2026-11-01.json',
      'my-notes.json',
    ]) {
      await drive.putFile(backups, name, '{}');
    }
    await store.saveProfileDoc('pilot', {
      name: 'Pat Example',
      certificates: [],
      medical: { class: '' },
    });
    const outcome = await syncWithDrive(store, drive, { now });
    expect(outcome).toMatchObject({
      kind: 'uploaded',
      keptCopy: 'logbook-2026-11-28.json',
      pruned: 1,
    });
    expect((await drive.listNames(backups)).sort()).toEqual([
      'logbook-2026-08-03.json',
      'logbook-2026-11-01.json',
      'logbook-2026-11-28.json',
      'my-notes.json',
    ]);
  });

  it('does not fail the sync when pruning fails', async () => {
    const now = clock('2026-11-28T09:00:00.000Z');
    const drive = createMemoryDrive(now);
    const store = await deviceWithLogten(now);
    await syncWithDrive(store, drive, { now });
    drive.trashFile = async () => {
      throw new Error('nope');
    };
    const backups = await drive.ensureSubfolder(await drive.ensureFolder(), 'backups');
    await drive.putFile(backups, 'logbook-2026-08-20.json', '{}');
    await drive.putFile(backups, 'logbook-2026-08-21.json', '{}');
    await store.saveProfileDoc('pilot', {
      name: 'Pat Example',
      certificates: [],
      medical: { class: '' },
    });
    expect((await syncWithDrive(store, drive, { now })).kind).toBe('uploaded');
  });
});

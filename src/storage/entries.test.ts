import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishDraft, newDraft, nextLeg } from '@core/entries';
import type { Entry } from '@core/model';
import { loadAudit, writeMainBook } from './audit';
import { collectBackup, restoreBackup } from './backup';
import { FlightLogDb } from './db';
import { createDexieStore } from './dexieStore';
import { deleteEntry, readMainBook, restoreEntry, saveEntry } from './entries';
import { importFile } from './importFile';
import type { LogbookStore } from './types';

const T = '2026-11-20T09:00:00Z';
const LATER = '2026-11-25T09:00:00Z';

let counter = 0;
const dbs: FlightLogDb[] = [];
function freshStore() {
  const db = new FlightLogDb(`entries-test-${Date.now()}-${counter++}`);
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

async function withBuiltLogbook(): Promise<LogbookStore> {
  const store = freshStore();
  await importFile(store, logten, { now: () => T });
  await importFile(store, foreflight, { now: () => T });
  await rebuild(store);
  return store;
}

async function rebuild(store: LogbookStore, at = T) {
  const audit = await loadAudit(store);
  if (!audit.ok) throw new Error('audit did not load');
  await writeMainBook(store, audit.audit, { now: () => at });
}

function typedLeg(id: string, crew: Entry['crew'] = []): Entry {
  const draft = newDraft('ga', '2026-11-24');
  draft.fields = {
    ...draft.fields,
    from: 'KAAA',
    to: 'KBBB',
    airframeId: 'af:N101AB',
    crew,
    durations: { total: 66 },
    dayTakeoffs: 1,
    landings: { dayFullStop: 1 },
  };
  const done = finishDraft(draft, { now: LATER, newId: id });
  if (!done.ok) throw new Error(JSON.stringify(done.problems));
  return done.entry;
}

const PERSON = {
  id: 'p:pat example',
  name: 'Pat Example',
  givenName: 'Pat',
  familyName: 'Example',
};

describe('typed entries', () => {
  it('are written to My logbook, creating it on a new device', async () => {
    const store = freshStore();
    const listener = vi.fn();
    store.subscribe(listener);
    expect(
      await saveEntry(store, typedLeg('m1', [{ personId: PERSON.id, role: 'SIC' }]), LATER, [
        PERSON,
      ]),
    ).toEqual({
      kind: 'written',
    });
    const book = await readMainBook(store);
    expect(book?.entries.map((e) => e.id)).toEqual(['m1']);
    expect(book?.people).toEqual([PERSON]);
    expect((await store.listBooks()).map((b) => [b.book, b.entryCount])).toEqual([['main', 1]]);
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
  });

  it('are edited in place, and deleted as a tombstone that can be undone', async () => {
    const store = freshStore();
    await saveEntry(store, typedLeg('m1'), LATER);
    await saveEntry(store, { ...typedLeg('m1'), remarks: 'Gusty' }, LATER);
    expect((await readMainBook(store))?.entries[0]?.remarks).toBe('Gusty');

    await deleteEntry(store, 'm1', LATER);
    const deleted = (await readMainBook(store))?.entries[0];
    expect(deleted?.deletedAt).toBe(LATER);
    expect((await store.listBooks())[0]?.entryCount).toBe(0);

    await restoreEntry(store, 'm1', LATER);
    expect((await readMainBook(store))?.entries[0]?.deletedAt).toBeUndefined();
    expect(await store.loadEntryEdits()).toEqual({});
  });

  it('survive "Build my logbook", with the people they name', async () => {
    const store = await withBuiltLogbook();
    const before = (await readMainBook(store))?.entries.length ?? 0;
    await saveEntry(store, typedLeg('m1', [{ personId: PERSON.id, role: 'SIC' }]), LATER, [PERSON]);
    await rebuild(store, LATER);
    const book = await readMainBook(store);
    expect(book?.entries.length).toBe(before + 1);
    expect(book?.entries.find((e) => e.id === 'm1')?.remarks).toBeUndefined();
    expect(book?.people.some((p) => p.id === PERSON.id)).toBe(true);
  });

  it('start the next leg from the last one', async () => {
    const store = freshStore();
    await saveEntry(store, typedLeg('m1'), LATER);
    const last = (await readMainBook(store))!.entries[0]!;
    expect(nextLeg(last).fields).toMatchObject({ from: 'KBBB', airframeId: 'af:N101AB' });
  });
});

describe('imported entries', () => {
  it('are corrected apart from the import, and the correction survives a rebuild', async () => {
    const store = await withBuiltLogbook();
    const imported = (await readMainBook(store))!.entries[0]!;
    expect(imported.source.kind).toBe('import');

    expect(await saveEntry(store, { ...imported, remarks: 'Fixed' }, LATER)).toEqual({
      kind: 'corrected',
    });
    // The stored book is untouched; the correction lives apart.
    expect((await store.loadBook('main'))?.entries[0]?.remarks).toBe(imported.remarks);
    expect(await store.loadEntryEdits()).toEqual({
      [imported.id]: { changes: { remarks: 'Fixed' }, editedAt: LATER },
    });

    await rebuild(store, LATER);
    expect((await readMainBook(store))?.entries.find((e) => e.id === imported.id)?.remarks).toBe(
      'Fixed',
    );
  });

  it('go back to as imported when the change is undone', async () => {
    const store = await withBuiltLogbook();
    const imported = (await readMainBook(store))!.entries[0]!;
    await saveEntry(store, { ...imported, remarks: 'Fixed' }, LATER);
    expect(await saveEntry(store, imported, LATER)).toEqual({ kind: 'reverted' });
    expect(await store.loadEntryEdits()).toEqual({});
  });

  it('are deleted by a correction, and come back with it removed', async () => {
    const store = await withBuiltLogbook();
    const imported = (await readMainBook(store))!.entries[0]!;
    await deleteEntry(store, imported.id, LATER);
    expect((await readMainBook(store))?.entries[0]?.deletedAt).toBe(LATER);
    expect((await store.loadBook('main'))?.entries[0]?.deletedAt).toBeUndefined();
    await restoreEntry(store, imported.id, LATER);
    expect((await readMainBook(store))?.entries[0]?.deletedAt).toBeUndefined();
  });

  it('report corrections whose flight has gone from the imports', async () => {
    const store = await withBuiltLogbook();
    await store.saveEntryEdits({ gone: { changes: { remarks: 'x' }, editedAt: LATER } });
    expect((await readMainBook(store))?.unmatchedCorrections).toEqual(['gone']);
  });
});

describe('backup', () => {
  it('carries typed entries and corrections to a new device', async () => {
    const store = await withBuiltLogbook();
    const imported = (await readMainBook(store))!.entries[0]!;
    await saveEntry(store, { ...imported, remarks: 'Fixed' }, LATER);
    await saveEntry(store, typedLeg('m1', [{ personId: PERSON.id, role: 'SIC' }]), LATER, [PERSON]);
    await store.saveProfileDoc('employment', [
      { id: 'j', airline: 'SKW', from: '2024-01-01', rule: '121' },
    ]);

    const fresh = freshStore();
    await restoreBackup(fresh, await collectBackup(store, { now: () => LATER }), {
      now: () => LATER,
    });
    const [before, after] = await Promise.all([readMainBook(store), readMainBook(fresh)]);
    expect(after).toEqual(before);
    expect(await fresh.loadProfileDoc('employment')).toEqual([
      { id: 'j', airline: 'SKW', from: '2024-01-01', rule: '121' },
    ]);
  });
});

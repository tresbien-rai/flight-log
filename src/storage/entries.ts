/**
 * Saving and deleting entries in My logbook. See docs/DESIGN.md §5.
 *
 * An entry typed in this app is written to the book as it is. An imported entry is never
 * changed in place: the change is kept as a correction (`src/core/entries/edits.ts`), so the
 * next "Build my logbook" keeps it. Deleting leaves a tombstone, which sync and merge need.
 */
import { applyEntryEdits, editBetween, type EntryEdits } from '@core/entries';
import type { Entry, Logbook, Person } from '@core/model';
import type { LogbookStore } from './types';

export const MAIN = 'main' as const;

/** Imported entries are corrected; anything else is written directly. */
export const isImported = (entry: Entry) => entry.source.kind === 'import';

export type SaveOutcome =
  /** Written to the book. */
  | { kind: 'written' }
  /** Kept as a correction to an imported entry. */
  | { kind: 'corrected' }
  /** An imported entry was put back as imported: its correction was removed. */
  | { kind: 'reverted' };

/**
 * Saves an entry of My logbook: a new or typed one directly, an imported one as a correction
 * measured against the entry as imported. `people` are new crew members it names.
 */
export async function saveEntry(
  store: LogbookStore,
  entry: Entry,
  at: string,
  people: readonly Person[] = [],
): Promise<SaveOutcome> {
  const [book, edits] = await Promise.all([store.loadBook(MAIN), store.loadEntryEdits()]);
  const imported = book?.entries.find((e) => e.id === entry.id && isImported(e));
  if (people.length > 0) await store.putInBook(MAIN, { people: [...people] }, at);
  if (!imported) {
    await store.putInBook(MAIN, { entries: [entry] }, at);
    return { kind: 'written' };
  }
  const edit = editBetween(imported, entry, at);
  const next: EntryEdits = { ...edits };
  if (edit) next[entry.id] = edit;
  else delete next[entry.id];
  await store.saveEntryEdits(next);
  return edit ? { kind: 'corrected' } : { kind: 'reverted' };
}

/** Deletes an entry of My logbook, leaving a tombstone (or a deleting correction). */
export async function deleteEntry(store: LogbookStore, id: string, at: string): Promise<void> {
  const current = (await readMainBook(store))?.entries.find((e) => e.id === id);
  if (!current) throw new Error('That entry is not in My logbook.');
  await saveEntry(store, { ...current, deletedAt: at, updatedAt: at }, at);
}

/** Brings back a deleted entry. */
export async function restoreEntry(store: LogbookStore, id: string, at: string): Promise<void> {
  const current = (await readMainBook(store))?.entries.find((e) => e.id === id);
  if (!current) throw new Error('That entry is not in My logbook.');
  const restored = { ...current, updatedAt: at };
  delete restored.deletedAt;
  await saveEntry(store, restored, at);
}

/** My logbook with the pilot's corrections applied, or undefined when there is none. */
export async function readMainBook(
  store: LogbookStore,
): Promise<(Logbook & { unmatchedCorrections: string[] }) | undefined> {
  const [book, edits] = await Promise.all([store.loadBook(MAIN), store.loadEntryEdits()]);
  if (!book) return undefined;
  const { logbook, unmatched } = applyEntryEdits(book, edits);
  return { ...logbook, unmatchedCorrections: unmatched };
}

/**
 * The pilot's corrections to entries that came from an import. See docs/DESIGN.md §5.
 *
 * The merged logbook is rebuilt from the exports and the audit decisions, so a change to an
 * imported entry is kept apart from it, by entry id, and applied whenever the book is read,
 * like aircraft edits. A correction holds only the fields that differ; `null` means the
 * field was cleared. Deleting an entry is a correction that sets `deletedAt`.
 */
import type { Entry, Logbook } from '../model';

/** Fields a correction cannot change: who the entry is and where it came from. */
type Fixed = 'id' | 'source' | 'createdAt' | 'updatedAt';
type Editable = Omit<Entry, Fixed>;

export type EntryChanges = { [K in keyof Editable]?: Editable[K] | null };

export interface EntryEdit {
  changes: EntryChanges;
  /** UTC ISO instant of the last change. */
  editedAt: string;
}

/** By entry id. */
export type EntryEdits = Record<string, EntryEdit>;

const FIXED = new Set<string>(['id', 'source', 'createdAt', 'updatedAt']);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The correction that turns `original` into `changed`, merged with an earlier correction of
 * the same entry. Undefined when the two are the same.
 */
export function editBetween(original: Entry, changed: Entry, at: string): EntryEdit | undefined {
  const changes: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(original), ...Object.keys(changed)]);
  for (const key of keys) {
    if (FIXED.has(key)) continue;
    const before = (original as unknown as Record<string, unknown>)[key];
    const after = (changed as unknown as Record<string, unknown>)[key];
    if (same(before, after)) continue;
    changes[key] = after === undefined ? null : after;
  }
  return Object.keys(changes).length > 0
    ? { changes: changes as EntryChanges, editedAt: at }
    : undefined;
}

/** An entry with its correction applied. */
export function applyEntryEdit(entry: Entry, edit: EntryEdit): Entry {
  const result: Record<string, unknown> = { ...entry };
  for (const [key, value] of Object.entries(edit.changes)) {
    if (FIXED.has(key)) continue;
    if (value === null) delete result[key];
    else result[key] = value;
  }
  result.updatedAt = edit.editedAt;
  return result as unknown as Entry;
}

/**
 * The book with every correction applied. `unmatched` lists corrections whose entry is not
 * in the book (an export that no longer has the flight), so they can be shown, not lost.
 */
export function applyEntryEdits(
  logbook: Logbook,
  edits: EntryEdits,
): { logbook: Logbook; unmatched: string[] } {
  const ids = new Set(logbook.entries.map((e) => e.id));
  const unmatched = Object.keys(edits).filter((id) => !ids.has(id));
  if (Object.keys(edits).length === unmatched.length) return { logbook, unmatched };
  const entries = logbook.entries.map((entry) => {
    const edit = edits[entry.id];
    return edit ? applyEntryEdit(entry, edit) : entry;
  });
  return { logbook: { ...logbook, entries }, unmatched };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Corrections from storage; malformed ones are dropped. */
export function completeEntryEdits(stored: unknown): EntryEdits {
  if (!isRecord(stored)) return {};
  const edits: EntryEdits = {};
  for (const [id, value] of Object.entries(stored)) {
    if (isRecord(value) && isRecord(value.changes) && typeof value.editedAt === 'string') {
      edits[id] = { changes: value.changes as EntryChanges, editedAt: value.editedAt };
    }
  }
  return edits;
}

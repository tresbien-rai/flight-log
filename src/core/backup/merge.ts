/**
 * Merging two devices' data, record by record. Pure. See docs/DESIGN.md §3.3, "Merging two
 * devices".
 *
 * A three-way merge: `base` is what this device last synced with Drive, `local` is this device
 * now, `remote` is Drive's `logbook.json`. A record changed on one side only takes that side's
 * version, so an addition, an edit or a deletion on either device comes through. A record
 * changed differently on both is a conflict: the newer of the two by its own time stamp wins
 * where the record has one (entries, corrections, decisions, export files); otherwise this
 * device's version stays. A record deleted on one side and edited on the other is kept, edited.
 *
 * Without a base (a device that last synced before merging existed), every record present on
 * either side is kept, so a deletion made on only one device comes back.
 */
import type { AircraftEdits } from '../aircraft';
import type { Logbook } from '../model';
import { decisionKey } from '../reconcile';
import { toBackup } from './backup';
import { canonicalJson } from './sync';
import type { Backup, BackupBook, BackupContents } from './types';

/** The parts of a backup, as the pilot would name them. */
export type MergePart =
  | 'export file'
  | 'audit decision'
  | 'aircraft edit'
  | 'correction'
  | 'document'
  | 'setting'
  | 'entry'
  | 'aircraft'
  | 'aircraft type'
  | 'training device'
  | 'person'
  | 'logbook build';

/** One record both devices changed differently. */
export interface MergeConflict {
  part: MergePart;
  /** The record's key: an entry id, a document name, a decision key… */
  key: string;
  /** Whose version was kept. */
  kept: 'this device' | 'Drive';
  /** Why: the newer change, or this device's when the record has no time stamp. */
  reason: 'newer' | 'this device' | 'kept the edit over the deletion';
}

export interface MergeResult {
  merged: Backup;
  /** Records the merge took from Drive that differ from this device: what it brings in. */
  fromRemote: number;
  /** Records this device has that Drive's copy lacks or holds differently. */
  fromLocal: number;
  conflicts: MergeConflict[];
}

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/** How a conflict on one kind of record is decided. */
type Stamp<T> = ((value: T) => string | undefined) | undefined;

interface Tally {
  fromRemote: number;
  fromLocal: number;
  conflicts: MergeConflict[];
}

/** Three-way merge of records by key. Absent means "not there" (or deleted). */
function mergeKeyed<T>(
  part: MergePart,
  base: ReadonlyMap<string, T>,
  local: ReadonlyMap<string, T>,
  remote: ReadonlyMap<string, T>,
  stamp: Stamp<T>,
  tally: Tally,
): Map<string, T> {
  const out = new Map<string, T>();
  const keys = new Set([...local.keys(), ...remote.keys(), ...base.keys()]);
  for (const key of keys) {
    const b = base.get(key);
    const l = local.get(key);
    const r = remote.get(key);
    let take: 'local' | 'remote';
    if (same(l, r)) take = 'local';
    else if (same(l, b)) take = 'remote';
    else if (same(r, b)) take = 'local';
    else {
      // Both changed it, differently.
      let reason: MergeConflict['reason'];
      if (l === undefined || r === undefined) {
        take = l === undefined ? 'remote' : 'local';
        reason = 'kept the edit over the deletion';
      } else {
        const ls = stamp?.(l);
        const rs = stamp?.(r);
        if (ls !== undefined && rs !== undefined && ls !== rs) {
          take = rs > ls ? 'remote' : 'local';
          reason = 'newer';
        } else {
          take = 'local';
          reason = 'this device';
        }
      }
      tally.conflicts.push({
        part,
        key,
        kept: take === 'local' ? 'this device' : 'Drive',
        reason,
      });
    }
    const value = take === 'local' ? l : r;
    if (take === 'remote' && !same(l, r)) tally.fromRemote++;
    if (take === 'local' && !same(l, r)) tally.fromLocal++;
    if (value !== undefined) out.set(key, value);
  }
  return out;
}

const byKey = <T>(items: readonly T[] | undefined, key: (item: T) => string) =>
  new Map((items ?? []).map((item) => [key(item), item]));

const fromRecord = <T>(record: Readonly<Record<string, T>> | undefined) =>
  new Map(Object.entries(record ?? {}));

const sortedValues = <T>(map: Map<string, T>) =>
  [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);

const sortedRecord = <T>(map: Map<string, T>): Record<string, T> =>
  Object.fromEntries([...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const AIRCRAFT_PARTS = ['types', 'airframes', 'devices', 'added', 'addedDevices'] as const;

const LOGBOOK_PARTS: readonly {
  key: keyof Logbook;
  part: MergePart;
  stamp?: (value: never) => string | undefined;
}[] = [
  {
    key: 'entries',
    part: 'entry',
    stamp: (e: { updatedAt: string; deletedAt?: string }) =>
      e.deletedAt && e.deletedAt > e.updatedAt ? e.deletedAt : e.updatedAt,
  },
  { key: 'airframes', part: 'aircraft' },
  { key: 'aircraftTypes', part: 'aircraft type' },
  { key: 'devices', part: 'training device' },
  { key: 'people', part: 'person' },
];

/** The merged logbook: its records merged by id, its build details from the newer build. */
function mergeMain(
  base: BackupBook | undefined,
  local: BackupBook | undefined,
  remote: BackupBook | undefined,
  tally: Tally,
): BackupBook | undefined {
  if (!local && !remote) return undefined;
  const logbook = {} as Logbook;
  for (const { key, part, stamp } of LOGBOOK_PARTS) {
    const id = (item: { id: string }) => item.id;
    const merged = mergeKeyed<{ id: string }>(
      part,
      byKey(base?.logbook[key], id),
      byKey(local?.logbook[key], id),
      byKey(remote?.logbook[key], id),
      stamp as Stamp<{ id: string }>,
      tally,
    );
    // Entries keep the order they were in, on this device first; the rest by id.
    const order = [...(local?.logbook[key] ?? []), ...(remote?.logbook[key] ?? [])].map(id);
    const seen = new Set<string>();
    const list: { id: string }[] = [];
    for (const k of order) {
      if (seen.has(k) || !merged.has(k)) continue;
      seen.add(k);
      list.push(merged.get(k)!);
    }
    (logbook as unknown as Record<string, unknown>)[key] = list;
  }
  // How it was built: from whichever side built it last.
  const info = (book: BackupBook | undefined) =>
    book ? { updatedAt: book.updatedAt, issues: book.issues, notes: book.notes } : undefined;
  const builds = mergeKeyed(
    'logbook build',
    fromRecord(base ? { main: info(base)! } : {}),
    fromRecord(local ? { main: info(local)! } : {}),
    fromRecord(remote ? { main: info(remote)! } : {}),
    (i) => i.updatedAt,
    tally,
  );
  const built = builds.get('main') ?? info(local) ?? info(remote)!;
  return { logbook, ...built };
}

/**
 * Merges this device's data with Drive's, against what this device last synced. The result is
 * a backup to write to both: this device and `logbook.json`.
 */
export function mergeBackups(
  base: Backup | undefined,
  local: Backup,
  remote: Backup,
  createdAt: string,
): MergeResult {
  const tally: Tally = { fromRemote: 0, fromLocal: 0, conflicts: [] };

  const sources = mergeKeyed(
    'export file',
    byKey(base?.sources, (s) => s.source),
    byKey(local.sources, (s) => s.source),
    byKey(remote.sources, (s) => s.source),
    (s) => s.importedAt,
    tally,
  );
  const decisions = mergeKeyed(
    'audit decision',
    byKey(base?.decisions, decisionKey),
    byKey(local.decisions, decisionKey),
    byKey(remote.decisions, decisionKey),
    (d) => d.decidedAt,
    tally,
  );
  const aircraftEdits = {} as AircraftEdits;
  for (const part of AIRCRAFT_PARTS) {
    const merged = mergeKeyed<unknown>(
      'aircraft edit',
      fromRecord<unknown>(base?.aircraftEdits[part]),
      fromRecord<unknown>(local.aircraftEdits[part]),
      fromRecord<unknown>(remote.aircraftEdits[part]),
      undefined,
      tally,
    );
    (aircraftEdits as unknown as Record<string, unknown>)[part] = sortedRecord(merged);
  }
  const entryEdits = mergeKeyed(
    'correction',
    fromRecord(base?.entryEdits),
    fromRecord(local.entryEdits),
    fromRecord(remote.entryEdits),
    (e) => e.editedAt,
    tally,
  );
  const documents = mergeKeyed(
    'document',
    fromRecord(base?.documents),
    fromRecord(local.documents),
    fromRecord(remote.documents),
    undefined,
    tally,
  );
  const settings = mergeKeyed(
    'setting',
    fromRecord(base?.settings),
    fromRecord(local.settings),
    fromRecord(remote.settings),
    undefined,
    tally,
  );
  const main = mergeMain(base?.main, local.main, remote.main, tally);

  const contents: BackupContents = {
    sources: sortedValues(sources),
    decisions: sortedValues(decisions),
    aircraftEdits,
    entryEdits: sortedRecord(entryEdits),
    documents: sortedRecord(documents),
    settings: sortedRecord(settings),
  };
  if (main) contents.main = main;
  return { merged: toBackup(contents, createdAt), ...tally };
}

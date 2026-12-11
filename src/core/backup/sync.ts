/**
 * Deciding what one sync with Google Drive should do. Pure. See docs/DESIGN.md §3.3.
 *
 * Drive holds one `logbook.json` (the backup file) and dated copies in `backups/`. A sync
 * uploads this device's backup over `logbook.json`, or does nothing; it never overwrites a
 * `logbook.json` it has not seen. When Drive's copy changed since this device last synced (a
 * second device), the two are merged first (`mergeBackups`).
 */
import type { Backup } from './types';

/** What this device remembers about Drive between syncs. Stored per device, not backed up. */
export interface SyncMemory {
  /** Drive's `modifiedTime` of `logbook.json` as this device last wrote or read it. */
  remoteModified?: string;
  /** `backupFingerprint` of what this device last uploaded or restored. */
  fingerprint?: string;
  /** `backupShape` of the same. */
  shape?: BackupShape;
  /** UTC ISO instant of the last sync that finished (uploaded or found nothing to do). */
  lastSyncedAt?: string;
}

/** The parts of a backup whose change counts as an import or bulk change. */
export interface BackupShape {
  /** `source@importedAt` per export file. */
  sources: string[];
  /** When the merged logbook was last built, if there is one. */
  mainBuiltAt?: string;
  decisions: number;
}

export interface SyncInput {
  /** This device's data now. */
  local: Backup;
  /** `logbook.json` on Drive, if there is one. */
  remote?: { modifiedTime: string };
  /** Names of the files in `backups/`. */
  backupNames: ReadonlySet<string>;
  memory: SyncMemory;
}

export type SyncPlan =
  | { action: 'nothing' }
  /** Upload over `logbook.json`; first copy the present one to `backups/<backupFirst>`. */
  | { action: 'upload'; backupFirst?: string }
  /** Drive has a logbook this device has never seen, and this device holds nothing. */
  | { action: 'offer-restore' }
  /**
   * Drive's logbook changed since this device last synced (another device, or a restore on
   * this one), and this device has data too: merge the two, then write the result to both.
   */
  | { action: 'merge' };

export const REMOTE_FILE = 'logbook.json';
export const BACKUP_FOLDER = 'backups';

/** cyrb53: a fast 53-bit string hash. Not cryptographic; only for "has anything changed". */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** JSON with object keys sorted, so the same data always gives the same text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );
}

/** The same for the same data, whenever the backup was made and in whatever key order. */
export function backupFingerprint(backup: Backup): string {
  return hash(canonicalJson({ ...backup, createdAt: '' }));
}

export function backupShape(backup: Backup): BackupShape {
  const shape: BackupShape = {
    sources: backup.sources.map((s) => `${s.source}@${s.importedAt}`),
    decisions: backup.decisions.length,
  };
  if (backup.main) shape.mainBuiltAt = backup.main.updatedAt;
  return shape;
}

/** An import, a rebuilt logbook, a restore, or decisions removed. */
export function isBulkChange(before: BackupShape | undefined, after: BackupShape): boolean {
  if (!before) return false;
  return (
    before.sources.join('|') !== after.sources.join('|') ||
    before.mainBuiltAt !== after.mainBuiltAt ||
    after.decisions < before.decisions
  );
}

/** True when the device holds nothing a pilot made. */
export function isEmptyBackup(backup: Backup): boolean {
  return (
    backup.sources.length === 0 &&
    backup.decisions.length === 0 &&
    backup.main === undefined &&
    Object.keys(backup.documents).length === 0 &&
    Object.keys(backup.entryEdits).length === 0 &&
    Object.values(backup.aircraftEdits).every((part) => Object.keys(part).length === 0)
  );
}

/** `logbook-2026-11-29.json`: the day's copy. */
export function dailyBackupName(modifiedTime: string): string {
  return `logbook-${modifiedTime.slice(0, 10)}.json`;
}

/** `logbook-2026-11-29-1405.json`: a copy kept before an import or bulk change (UTC). */
export function bulkBackupName(modifiedTime: string): string {
  return `logbook-${modifiedTime.slice(0, 10)}-${modifiedTime.slice(11, 13)}${modifiedTime.slice(14, 16)}.json`;
}

/**
 * What a sync should do. The copy kept before an upload is of Drive's present `logbook.json`,
 * named by the day it was written: at most one a day, plus one before every bulk change.
 */
export function planSync({ local, remote, backupNames, memory }: SyncInput): SyncPlan {
  if (remote && remote.modifiedTime !== memory.remoteModified) {
    return isEmptyBackup(local) ? { action: 'offer-restore' } : { action: 'merge' };
  }
  if (remote && backupFingerprint(local) === memory.fingerprint) return { action: 'nothing' };
  if (!remote) {
    return isEmptyBackup(local) ? { action: 'nothing' } : { action: 'upload' };
  }
  const daily = dailyBackupName(remote.modifiedTime);
  if (isBulkChange(memory.shape, backupShape(local))) {
    return { action: 'upload', backupFirst: bulkBackupName(remote.modifiedTime) };
  }
  return backupNames.has(daily) ? { action: 'upload' } : { action: 'upload', backupFirst: daily };
}

const DATED = /^logbook-(\d{4})-(\d{2})-(\d{2})(?:-(\d{4}))?\.json$/;
const DAY_MS = 86_400_000;

/**
 * Which dated copies in `backups/` can go: everything from the last `keepDays` days stays;
 * from older months only the earliest copy of each month stays. Files with other names are
 * the pilot's and are never touched.
 */
export function backupsToPrune(names: readonly string[], today: string, keepDays = 60): string[] {
  const cutoff = Date.parse(`${today}T00:00:00Z`) - keepDays * DAY_MS;
  const firstOfMonth = new Map<string, string>();
  const old: { name: string; key: string }[] = [];
  for (const name of names) {
    const m = DATED.exec(name);
    if (!m) continue;
    const day = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    if (day >= cutoff) continue;
    const key = `${m[1]}-${m[2]}-${m[3]}-${m[4] ?? '0000'}`;
    const month = `${m[1]}-${m[2]}`;
    old.push({ name, key });
    const first = firstOfMonth.get(month);
    if (first === undefined || key < first) firstOfMonth.set(month, key);
  }
  const keep = new Set(firstOfMonth.values());
  return old.filter((f) => !keep.has(f.key)).map((f) => f.name);
}

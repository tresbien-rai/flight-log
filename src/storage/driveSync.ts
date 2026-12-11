/**
 * One sync of this device with the pilot's Drive, and restoring from it. Glue between the
 * store, the Drive calls and the pure plan in core. See docs/DESIGN.md §3.3.
 */
import type { AirportLookup } from '@core/airports';
import {
  BACKUP_FOLDER,
  backupFingerprint,
  backupShape,
  bulkBackupName,
  backupsToPrune,
  mergeBackups,
  parseBackup,
  planSync,
  REMOTE_FILE,
  serializeBackup,
  type Backup,
  type MergeConflict,
  type SyncMemory,
} from '@core/backup';
import { collectBackup, restoreBackup, type RestoreOutcome } from './backup';
import type { DriveApi } from './drive';
import type { LogbookStore } from './types';

/** Where this device keeps its `SyncMemory`. A device setting; not in the backup. */
export const SYNC_MEMORY_SETTING = 'drive.sync';
/**
 * The backup as this device last synced it (the text of `logbook.json` it wrote or read): the
 * base of the next merge. A device setting; not in the backup.
 */
export const SYNC_BASE_SETTING = 'drive.base';

/** What a merge with another device's data did. */
export interface MergeReport {
  /** Records brought in from Drive. */
  fromRemote: number;
  /** Records of this device that Drive's copy did not have. */
  fromLocal: number;
  conflicts: MergeConflict[];
}

export type SyncOutcome =
  | {
      kind: 'uploaded';
      at: string;
      keptCopy?: string;
      pruned?: number;
      /** Present when Drive's copy had changed and was merged first. */
      merged?: MergeReport;
    }
  | { kind: 'unchanged'; at: string; merged?: MergeReport }
  | { kind: 'empty' }
  | { kind: 'offer-restore'; remoteModified: string };

/** A merge gives up after this many times finding Drive or the device changed under it. */
const MERGE_TRIES = 3;

export async function loadSyncMemory(store: LogbookStore): Promise<SyncMemory> {
  const stored = await store.getSetting<unknown>(SYNC_MEMORY_SETTING);
  return typeof stored === 'object' && stored !== null ? (stored as SyncMemory) : {};
}

async function remember(store: LogbookStore, backup: Backup, remoteModified: string, at: string) {
  const memory: SyncMemory = {
    remoteModified,
    fingerprint: backupFingerprint(backup),
    shape: backupShape(backup),
    lastSyncedAt: at,
  };
  await store.setSetting(SYNC_BASE_SETTING, serializeBackup(backup));
  await store.setSetting(SYNC_MEMORY_SETTING, memory);
}

/** The backup this device last synced, if it kept one and it can still be read. */
async function loadBase(store: LogbookStore): Promise<Backup | undefined> {
  const text = await store.getSetting<unknown>(SYNC_BASE_SETTING);
  if (typeof text !== 'string') return undefined;
  const parsed = parseBackup(text);
  return parsed.ok ? parsed.backup : undefined;
}

async function locate(drive: DriveApi) {
  const folder = await drive.ensureFolder();
  const remote = await drive.findFile(folder, REMOTE_FILE);
  return { folder, remote };
}

async function upload(
  store: LogbookStore,
  drive: DriveApi,
  local: Backup,
  folder: string,
  copy: { fileId: string; name: string } | undefined,
  at: string,
): Promise<SyncOutcome> {
  if (copy) {
    const backups = await drive.ensureSubfolder(folder, BACKUP_FOLDER);
    await drive.copyFile(copy.fileId, backups, copy.name);
  }
  const written = await drive.putFile(folder, REMOTE_FILE, serializeBackup(local));
  await remember(store, local, written.modifiedTime, at);
  const outcome: SyncOutcome = copy
    ? { kind: 'uploaded', at, keptCopy: copy.name }
    : { kind: 'uploaded', at };
  if (copy) {
    const pruned = await prune(drive, folder, at);
    if (pruned > 0) outcome.pruned = pruned;
  }
  return outcome;
}

/**
 * Moves old dated copies to Drive's trash (see `backupsToPrune`). A failure here does not
 * fail the sync: the upload has happened, and the next sync tries again.
 */
async function prune(drive: DriveApi, folder: string, at: string): Promise<number> {
  try {
    const backups = await drive.ensureSubfolder(folder, BACKUP_FOLDER);
    const files = await drive.listFiles(backups);
    const doomed = new Set(
      backupsToPrune(
        files.map((f) => f.name),
        at.slice(0, 10),
      ),
    );
    let count = 0;
    for (const file of files) {
      if (!doomed.has(file.name)) continue;
      await drive.trashFile(file.id);
      count++;
    }
    return count;
  } catch {
    return 0;
  }
}

/**
 * Uploads this device's data when it changed, keeping a dated copy of what it replaces. Never
 * overwrites a `logbook.json` this device has not seen: when Drive's copy changed since the
 * last sync, the two are merged first (`mergeWithDrive`); an empty device is offered Drive's.
 */
export async function syncWithDrive(
  store: LogbookStore,
  drive: DriveApi,
  deps: SyncDeps,
): Promise<SyncOutcome> {
  const [local, memory] = await Promise.all([collectBackup(store, deps), loadSyncMemory(store)]);
  const { folder, remote } = await locate(drive);
  let backupNames = new Set<string>();
  if (remote) {
    const backups = await drive.ensureSubfolder(folder, BACKUP_FOLDER);
    backupNames = new Set(await drive.listNames(backups));
  }
  const plan = planSync({ local, remote, backupNames, memory });
  const at = deps.now();
  switch (plan.action) {
    case 'nothing':
      if (!remote) return { kind: 'empty' };
      await store.setSetting(SYNC_MEMORY_SETTING, { ...memory, lastSyncedAt: at });
      return { kind: 'unchanged', at };
    case 'offer-restore':
      return {
        kind: 'offer-restore',
        remoteModified: (remote as { modifiedTime: string }).modifiedTime,
      };
    case 'merge':
      return mergeWithDrive(store, drive, deps);
    case 'upload':
      return upload(
        store,
        drive,
        local,
        folder,
        remote && plan.backupFirst ? { fileId: remote.id, name: plan.backupFirst } : undefined,
        at,
      );
  }
}

export interface SyncDeps {
  now: () => string;
  /** Airport data, needed only when a merge brings in an export file this device lacks. */
  airports?: () => Promise<AirportLookup | undefined>;
}

/**
 * Merges this device's data with Drive's changed copy (`mergeBackups`), writes the result to
 * this device, then uploads it over `logbook.json`, keeping a dated copy of what it replaces.
 * If the device or Drive changes while it works, it starts again from the new state.
 */
export async function mergeWithDrive(
  store: LogbookStore,
  drive: DriveApi,
  deps: SyncDeps,
): Promise<SyncOutcome> {
  for (let attempt = 1; ; attempt++) {
    const [local, base] = await Promise.all([collectBackup(store, deps), loadBase(store)]);
    const { folder, remote } = await locate(drive);
    if (!remote) return syncWithDrive(store, drive, deps);
    const parsed = parseBackup(await drive.readFile(remote.id));
    if (!parsed.ok) {
      throw new Error(`The logbook on Google Drive cannot be read: ${parsed.message}`);
    }
    const at = deps.now();
    const { merged, fromRemote, fromLocal, conflicts } = mergeBackups(
      base,
      local,
      parsed.backup,
      at,
    );
    const report: MergeReport = { fromRemote, fromLocal, conflicts };
    const mergedPrint = backupFingerprint(merged);

    // Write the merge to this device, unless the pilot changed something meanwhile.
    if (mergedPrint !== backupFingerprint(local)) {
      const now = await collectBackup(store, deps);
      if (backupFingerprint(now) !== backupFingerprint(local)) {
        if (attempt < MERGE_TRIES) continue;
        throw new Error('This device kept changing while it merged with Drive.');
      }
      const changedSource = merged.sources.some(
        (s) => !local.sources.some((l) => l.source === s.source && l.importedAt === s.importedAt),
      );
      const airports = changedSource ? await deps.airports?.() : undefined;
      await restoreBackup(store, merged, { airports, now: deps.now }, local);
    }

    // Upload it, unless Drive already holds exactly this, or changed meanwhile.
    if (mergedPrint === backupFingerprint(parsed.backup)) {
      await remember(store, merged, remote.modifiedTime, at);
      return { kind: 'unchanged', at, merged: report };
    }
    const still = await drive.findFile(folder, REMOTE_FILE);
    if (still?.modifiedTime !== remote.modifiedTime) {
      // Another device wrote meanwhile: what is on this device is now the merge, so merge again
      // from it, with the base it was merged from.
      if (attempt < MERGE_TRIES) continue;
      throw new Error('Google Drive kept changing while this device merged with it.');
    }
    const outcome = await upload(
      store,
      drive,
      merged,
      folder,
      { fileId: remote.id, name: bulkBackupName(remote.modifiedTime) },
      at,
    );
    return outcome.kind === 'uploaded' ? { ...outcome, merged: report } : outcome;
  }
}

/** Drive's logbook, read and checked, or undefined when there is none. */
export async function readDriveCopy(
  drive: DriveApi,
): Promise<{ backup: Backup; modifiedTime: string } | undefined> {
  const { remote } = await locate(drive);
  if (!remote) return undefined;
  const parsed = parseBackup(await drive.readFile(remote.id));
  if (!parsed.ok) throw new Error(`The logbook on Google Drive cannot be read: ${parsed.message}`);
  return { backup: parsed.backup, modifiedTime: remote.modifiedTime };
}

/** Replaces this device's data with Drive's logbook, then counts as synced with it. */
export async function restoreFromDrive(
  store: LogbookStore,
  copy: { backup: Backup; modifiedTime: string },
  deps: { airports?: AirportLookup; now: () => string },
): Promise<RestoreOutcome> {
  const outcome = await restoreBackup(store, copy.backup, deps);
  // What the device now holds, as a backup, so the next sync sees nothing new.
  await remember(store, await collectBackup(store, deps), copy.modifiedTime, deps.now());
  return outcome;
}

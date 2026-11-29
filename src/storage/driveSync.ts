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
  parseBackup,
  planSync,
  REMOTE_FILE,
  serializeBackup,
  type Backup,
  type SyncMemory,
} from '@core/backup';
import { collectBackup, restoreBackup, type RestoreOutcome } from './backup';
import type { DriveApi } from './drive';
import type { LogbookStore } from './types';

/** Where this device keeps its `SyncMemory`. A device setting; not in the backup. */
export const SYNC_MEMORY_SETTING = 'drive.sync';

export type SyncOutcome =
  | { kind: 'uploaded'; at: string; keptCopy?: string; pruned?: number }
  | { kind: 'unchanged'; at: string }
  | { kind: 'empty' }
  | { kind: 'offer-restore'; remoteModified: string }
  | { kind: 'conflict'; remoteModified: string };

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
  await store.setSetting(SYNC_MEMORY_SETTING, memory);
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
 * overwrites a `logbook.json` this device has not seen: it returns `conflict` or
 * `offer-restore` and leaves the choice to the pilot.
 */
export async function syncWithDrive(
  store: LogbookStore,
  drive: DriveApi,
  deps: { now: () => string },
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
    case 'conflict':
      return {
        kind: 'conflict',
        remoteModified: (remote as { modifiedTime: string }).modifiedTime,
      };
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

/**
 * After a conflict, when the pilot keeps this device's data: Drive's logbook is copied to
 * `backups/` first, then replaced.
 */
export async function replaceDriveCopy(
  store: LogbookStore,
  drive: DriveApi,
  deps: { now: () => string },
): Promise<SyncOutcome> {
  const local = await collectBackup(store, deps);
  const { folder, remote } = await locate(drive);
  const copy = remote
    ? { fileId: remote.id, name: bulkBackupName(remote.modifiedTime) }
    : undefined;
  return upload(store, drive, local, folder, copy, deps.now());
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

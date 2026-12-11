import { Link } from 'react-router';
import { useDriveSync, type DriveSync } from '../sync/DriveSyncProvider';
import { formatImportedAt } from '../lib/format';

type Tone = 'ok' | 'muted' | 'warning' | 'error';

/** `14:05` today, else the date. */
function when(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** What the header says about syncing, and what Settings would tell the pilot. */
export function syncSummary(
  sync: Pick<DriveSync, 'state' | 'lastSyncedAt' | 'choice'>,
  now = new Date(),
): { text: string; detail: string; tone: Tone } {
  const last = sync.lastSyncedAt;
  const lastText = last ? `Last synced ${formatImportedAt(last)}.` : 'Not synced yet.';
  if (sync.choice) {
    return {
      text: 'Sync waiting',
      detail: 'Syncing waits for a choice in Settings.',
      tone: 'warning',
    };
  }
  switch (sync.state.kind) {
    case 'syncing':
      return { text: 'Syncing…', detail: lastText, tone: 'muted' };
    case 'failed':
      return {
        text: 'Sync failed',
        detail: `${sync.state.message} ${sync.state.advice}`,
        tone: 'error',
      };
    case 'signed-out':
      return {
        text: 'Not syncing',
        detail: `Signed out of Google Drive; changes stay on this device until you sign in again. ${lastText}`,
        tone: 'warning',
      };
    case 'restored':
      return { text: 'Restored from Drive', detail: lastText, tone: 'ok' };
    case 'synced':
      return { text: `Synced ${when(sync.state.at, now)}`, detail: lastText, tone: 'ok' };
    case 'idle':
      return last
        ? { text: `Synced ${when(last, now)}`, detail: lastText, tone: 'ok' }
        : { text: 'Drive on', detail: lastText, tone: 'muted' };
  }
}

/** The sync state in the header, linking to the Google Drive settings. */
export function SyncStatus() {
  const sync = useDriveSync();
  if (!sync.available) return null;
  const { text, detail, tone } = syncSummary(sync);
  return (
    <Link
      to="/settings"
      className={`sync-status sync-status--${tone}`}
      title={detail}
      aria-label={`${text}. ${detail} Open settings.`}
    >
      <span className="sync-status-dot" aria-hidden="true" />
      {text}
    </Link>
  );
}

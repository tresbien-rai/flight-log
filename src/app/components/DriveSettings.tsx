import { useEffect, useState } from 'react';
import { summarizeBackup, type Backup } from '@core/backup';
import { collectBackup, FOLDER_NAME, type RestoreOutcome } from '@storage/index';
import { BOOK_LABELS } from '../lib/books';
import { formatImportedAt } from '../lib/format';
import { isStandalone } from '../lib/googleSignIn';
import { useStore } from '../store/StoreProvider';
import { useDriveSync, type DriveChoice } from '../sync/DriveSyncProvider';
import { SummaryList } from './BackupSettings';

type Copy = { backup: Backup; modifiedTime: string };

const clock = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

/** The choice between Drive's logbook and this device's, with what each holds. */
function ChoicePanel({
  choice,
  onRestored,
}: {
  choice: DriveChoice;
  onRestored: (backup: Backup) => void;
}) {
  const store = useStore();
  const sync = useDriveSync();
  const [loaded, setLoaded] = useState<
    | { status: 'loading' }
    | { status: 'ready'; copy: Copy | undefined; here: Backup }
    | { status: 'error'; message: string }
  >({ status: 'loading' });
  const [phase, setPhase] = useState<
    { name: 'idle' } | { name: 'working' } | { name: 'failed'; message: string }
  >({ name: 'idle' });

  const { loadDriveCopy } = sync;
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadDriveCopy(),
      collectBackup(store, { now: () => new Date().toISOString() }),
    ]).then(
      ([copy, here]) => {
        if (!cancelled) setLoaded({ status: 'ready', copy, here });
      },
      (error: unknown) => {
        if (!cancelled)
          setLoaded({
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [loadDriveCopy, store]);

  async function restore(copy: Copy) {
    setPhase({ name: 'working' });
    try {
      await sync.restore(copy);
      onRestored(copy.backup);
    } catch (error) {
      setPhase({ name: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  }

  const title =
    choice.kind === 'conflict'
      ? 'The logbook on Google Drive was changed elsewhere.'
      : choice.kind === 'offer-restore'
        ? 'Google Drive has a logbook. Put it on this device?'
        : 'Restore this device from Google Drive?';

  return (
    <div className="outcome outcome--warn" role="alertdialog" aria-labelledby="drive-choice-title">
      <p id="drive-choice-title" className="outcome-title">
        {title}
      </p>
      {choice.kind === 'conflict' ? (
        <p>
          Syncing is paused so neither copy is lost. This happens when another device synced, or
          after a restore. Choose which to keep; the other is not merged.
        </p>
      ) : null}
      {loaded.status === 'loading' ? <p className="muted">Reading the logbook on Drive…</p> : null}
      {loaded.status === 'error' ? <p role="alert">{loaded.message}</p> : null}
      {loaded.status === 'ready' && !loaded.copy ? (
        <p>There is no logbook on Google Drive yet.</p>
      ) : null}
      {loaded.status === 'ready' && loaded.copy ? (
        <>
          <p>On Google Drive, saved {formatImportedAt(loaded.copy.modifiedTime)}:</p>
          <SummaryList summary={summarizeBackup(loaded.copy.backup)} />
          <p>On this device:</p>
          <SummaryList summary={summarizeBackup(loaded.here)} />
        </>
      ) : null}
      {phase.name === 'failed' ? <p role="alert">{phase.message}</p> : null}
      <div className="actions">
        {loaded.status === 'ready' && loaded.copy ? (
          <button
            type="button"
            className={choice.kind === 'offer-restore' ? 'btn btn-primary' : 'btn btn-danger'}
            disabled={phase.name === 'working'}
            onClick={() => void restore(loaded.copy as Copy)}
          >
            {choice.kind === 'offer-restore'
              ? 'Put Drive’s logbook on this device'
              : 'Replace this device with Drive’s'}
          </button>
        ) : null}
        {choice.kind === 'conflict' ? (
          <button
            type="button"
            className="btn"
            disabled={phase.name === 'working'}
            onClick={() => void sync.keepThisDevice()}
          >
            Keep this device’s, and upload it
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          disabled={phase.name === 'working'}
          onClick={sync.dismissChoice}
        >
          {choice.kind === 'conflict' ? 'Decide later' : 'Not now'}
        </button>
      </div>
      {choice.kind === 'conflict' ? (
        <p className="muted">
          Keeping this device’s saves Drive’s present copy in the backups folder first.
        </p>
      ) : null}
    </div>
  );
}

function Restored({ outcome }: { outcome: RestoreOutcome }) {
  return (
    <div className="outcome outcome--ok" role="status">
      <p className="outcome-title">Restored from Google Drive</p>
      <p>
        {outcome.books.length > 0
          ? `Books on this device: ${outcome.books.map((b) => BOOK_LABELS[b.book]).join(', ')}.`
          : 'The logbook on Drive held no books.'}
      </p>
      {outcome.unreadable.map((u) => (
        <p key={u.source}>
          The export {u.fileName} could not be read into a book: {u.message}
        </p>
      ))}
    </div>
  );
}

/**
 * Google Drive: sign in, and this device's data is kept in a "Flight Log" folder in the
 * pilot's Drive, with dated copies. See docs/DESIGN.md §3.3.
 */
export function DriveSettings({ onRestored }: { onRestored: (backup: Backup) => void }) {
  const sync = useDriveSync();
  const { token, state, lastSyncedAt, choice, record } = sync;
  const signedIn = token !== undefined;
  const busy = state.kind === 'syncing';

  return (
    <fieldset className="settings-group">
      <legend className="section-title">Google Drive</legend>
      <p className="lede">
        While you are signed in, everything in a backup is kept in a “{FOLDER_NAME}” folder in your
        Google Drive and updated after each change, with a dated copy of what it replaces in its
        backups folder. The app sees only files it made. Nothing waits on Drive: changes stay on
        this device and sync the next time you are signed in.
      </p>
      <p>
        {lastSyncedAt
          ? `Last synced from this device: ${formatImportedAt(lastSyncedAt)}.`
          : 'Not synced from this device yet.'}{' '}
        {signedIn
          ? `Signed in until about ${new Date(token.expiresAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.`
          : 'Not signed in. Google sign-ins last about an hour.'}
      </p>
      {!sync.available ? (
        <p className="muted">
          The app was built without a Google client ID (VITE_GOOGLE_CLIENT_ID), so it cannot sign
          in.
        </p>
      ) : (
        <div className="actions">
          {signedIn ? (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || choice !== undefined}
                onClick={() => void sync.syncNow()}
              >
                Sync now
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || choice !== undefined}
                onClick={sync.askToRestore}
              >
                Restore from Drive…
              </button>
              <button type="button" className="btn btn-link" onClick={sync.signOut}>
                Sign out
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void sync.signInWithWindow()}
              >
                Sign in with Google
              </button>
              <button
                type="button"
                className="btn btn-link"
                onClick={() => void sync.signInByLeaving()}
              >
                Sign in by leaving this page instead
              </button>
            </>
          )}
        </div>
      )}

      <div aria-live="polite" className="outcome-region">
        {state.kind === 'syncing' ? (
          <div className="outcome" role="status">
            <p className="outcome-title">Syncing with Google Drive…</p>
            <progress className="progress" aria-label="Sync progress" />
          </div>
        ) : null}
        {state.kind === 'synced' && state.uploaded ? (
          <p className="muted" role="status">
            Synced at {clock(state.at)}.
            {state.keptCopy ? ` The copy it replaced is kept as backups/${state.keptCopy}.` : ''}
          </p>
        ) : null}
        {state.kind === 'restored' ? <Restored outcome={state.outcome} /> : null}
        {state.kind === 'failed' ? (
          <div className="outcome outcome--error" role="alert">
            <p className="outcome-title">Google Drive: {state.message}</p>
            <p>{state.advice}</p>
          </div>
        ) : null}
        {choice ? <ChoicePanel choice={choice} onRestored={onRestored} /> : null}
      </div>

      {record.length > 0 ? (
        <details className="trial-log">
          <summary>Sign-in and sync record ({record.length})</summary>
          <ol aria-label="Sync record">
            {record.map((entry, i) => (
              <li key={i}>
                <span className="muted">{formatImportedAt(entry.at)}</span> {entry.text}
              </li>
            ))}
          </ol>
          <p className="muted trial-agent">
            Running as the {isStandalone() ? 'home-screen app' : 'browser tab'}.{' '}
            {navigator.userAgent}
          </p>
          <button type="button" className="btn btn-link" onClick={sync.clearRecord}>
            Clear this record
          </button>
        </details>
      ) : null}
    </fieldset>
  );
}

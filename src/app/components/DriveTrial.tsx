import { useCallback, useEffect, useRef, useState } from 'react';
import { createDriveApi, DriveError, FOLDER_NAME, type DriveApi } from '@storage/index';
import {
  clearRedirectResult,
  peekRedirectResult,
  redirectUri,
  startRedirectSignIn,
  type RedirectResult,
} from '../lib/googleRedirect';
import {
  GOOGLE_CLIENT_ID,
  isStandalone,
  signIn,
  SignInError,
  type GoogleToken,
} from '../lib/googleSignIn';
import { formatImportedAt } from '../lib/format';
import { useStore } from '../store/StoreProvider';

const TEST_FILE = 'sign-in-test.json';
/** Where the record of sign-in attempts is kept, so it survives a reload or a redirect. */
export const TRIAL_LOG_SETTING = 'drive.trialLog';
const LOG_LIMIT = 40;
const POPUP_STARTED = 'Sign-in with a Google window started.';

export interface TrialLogEntry {
  /** UTC ISO instant. */
  at: string;
  text: string;
}

type Phase =
  | { name: 'idle' }
  | { name: 'working'; step: string }
  | { name: 'ok'; title: string; detail: string }
  | { name: 'failed'; title: string; detail: string; advice: string };

const ADVICE: Record<string, string> = {
  'popup-blocked':
    'The browser did not allow Google’s sign-in window. Try “Sign in by leaving this page” instead.',
  'popup-closed':
    'The sign-in window closed before Google answered. Try “Sign in by leaving this page” instead.',
  denied:
    'Google refused. Check that this Google account is listed as a test user while the project is unpublished, and that it allowed access to files this app creates.',
  state: 'Start the sign-in again from this page.',
  'script-failed': 'Google’s sign-in script needs the network. Check the connection and try again.',
  'no-client-id':
    'The app was built without a Google client ID (VITE_GOOGLE_CLIENT_ID), so it cannot sign in.',
};

const isLog = (value: unknown): value is TrialLogEntry[] =>
  Array.isArray(value) &&
  value.every(
    (e) =>
      typeof e === 'object' &&
      e !== null &&
      typeof (e as TrialLogEntry).at === 'string' &&
      typeof (e as TrialLogEntry).text === 'string',
  );

const clock = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

/**
 * A trial of Google sign-in and Drive, to find out whether it works on this device (above all
 * from the iPad home-screen app) before sync is built on it. It offers two ways to sign in — a
 * Google window, and leaving the page for Google and coming back — and keeps a record of every
 * attempt, so a window that closes by itself still leaves a trace. "Write a test file" writes
 * one small file into the "Flight Log" folder and reads it back. Nothing from the logbook is sent.
 */
export function DriveTrial({
  driveFor = createDriveApi,
  signInWith = signIn,
  redirectWith = startRedirectSignIn,
  hasClientId = GOOGLE_CLIENT_ID !== undefined,
}: {
  /** Tests pass a fake Drive and fake sign-ins. */
  driveFor?: (token: () => string | undefined) => DriveApi;
  signInWith?: () => Promise<GoogleToken>;
  redirectWith?: () => void;
  hasClientId?: boolean;
}) {
  const store = useStore();
  const [token, setToken] = useState<GoogleToken>();
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const [log, setLog] = useState<TrialLogEntry[]>([]);
  /** The log as last written, so quick successive entries do not overwrite each other. */
  const logRef = useRef<TrialLogEntry[]>([]);
  /** The token the Drive calls read, kept outside render so a call sees a fresh one. */
  const current = useRef<GoogleToken>(undefined);
  const standalone = isStandalone();

  const record = useCallback(
    (text: string) => {
      const next = [...logRef.current, { at: new Date().toISOString(), text }].slice(-LOG_LIMIT);
      logRef.current = next;
      setLog(next);
      return store.setSetting(TRIAL_LOG_SETTING, next).catch(() => undefined);
    },
    [store],
  );

  const accept = useCallback(
    (received: GoogleToken, how: string) => {
      current.current = received;
      setToken(received);
      void record(
        `${how}: Google gave access until ${clock(new Date(received.expiresAt).toISOString())}.`,
      );
    },
    [record],
  );

  const failure = useCallback(
    (error: unknown): Phase => {
      if (error instanceof SignInError) {
        void record(`Sign-in failed (${error.reason}): ${error.message}`);
        return {
          name: 'failed',
          title: 'Signing in to Google did not work.',
          detail: error.message,
          advice: ADVICE[error.reason] ?? 'Try again.',
        };
      }
      const status = error instanceof DriveError ? error.status : undefined;
      const message = error instanceof Error ? error.message : String(error);
      void record(`Drive failed${status === undefined ? '' : ` (${status})`}: ${message}`);
      if (status === 401) {
        current.current = undefined;
        setToken(undefined);
        return {
          name: 'failed',
          title: 'The Google sign-in has lapsed.',
          detail: message,
          advice: 'Sign in again. Nothing on this device changed.',
        };
      }
      return {
        name: 'failed',
        title: 'Google Drive did not accept the test file.',
        detail: message,
        advice:
          status === 403
            ? 'Check that the Drive API is enabled in the Google Cloud project and the drive.file scope is on the consent screen.'
            : 'Nothing on this device changed. Try again.',
      };
    },
    [record],
  );

  // On arrival: load the record, note an attempt the page did not live to see answered, and
  // take the answer of a redirect sign-in.
  useEffect(() => {
    let cancelled = false;
    const redirect: RedirectResult | undefined = peekRedirectResult();
    store.getSetting<unknown>(TRIAL_LOG_SETTING).then(
      (stored) => {
        if (cancelled) return;
        logRef.current = isLog(stored) ? stored : [];
        setLog(logRef.current);
        if (logRef.current.at(-1)?.text === POPUP_STARTED) {
          void record('The page was reloaded or reopened before Google answered.');
        }
        if (redirect) {
          clearRedirectResult();
          if (redirect.kind === 'token') {
            accept(redirect.token, 'Back from Google');
            setPhase({ name: 'idle' });
          } else {
            void record(`Back from Google with an error (${redirect.reason}): ${redirect.message}`);
            setPhase({
              name: 'failed',
              title: 'Signing in to Google did not work.',
              detail: redirect.message,
              advice: ADVICE[redirect.reason] ?? 'Try again.',
            });
          }
        }
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [store, record, accept]);

  async function popupSignIn() {
    setPhase({ name: 'working', step: 'Waiting for Google…' });
    await record(POPUP_STARTED);
    const onVisibility = () =>
      void record(
        document.visibilityState === 'hidden'
          ? 'This page went to the background.'
          : 'This page is showing again.',
      );
    document.addEventListener('visibilitychange', onVisibility);
    try {
      accept(await signInWith(), 'Google window');
      setPhase({ name: 'idle' });
    } catch (error) {
      setPhase(failure(error));
    } finally {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  }

  async function redirectSignIn() {
    setPhase({ name: 'working', step: 'Going to Google…' });
    await record(
      `Leaving for Google; it should send this page back to ${redirectUri(location.origin)}`,
    );
    try {
      redirectWith();
    } catch (error) {
      setPhase(
        failure(new SignInError('error', error instanceof Error ? error.message : String(error))),
      );
    }
  }

  async function writeTest() {
    setPhase({ name: 'working', step: 'Writing a test file to Drive…' });
    try {
      const drive = driveFor(() => {
        const held = current.current;
        return held && held.expiresAt > Date.now() ? held.accessToken : undefined;
      });
      const folder = await drive.ensureFolder();
      const text = JSON.stringify({
        purpose: 'Sign-in test. Safe to delete.',
        madeAt: new Date().toISOString(),
        runningAs: standalone ? 'home-screen app' : 'browser tab',
      });
      const file = await drive.putFile(folder, TEST_FILE, text);
      const back = await drive.readFile(file.id);
      if (back !== text) throw new Error('The file read back from Drive is not what was written.');
      void record(`Wrote and read back ${TEST_FILE} in “${FOLDER_NAME}”.`);
      setPhase({
        name: 'ok',
        title: 'Google Drive works from here.',
        detail: `Wrote ${TEST_FILE} (${text.length} bytes) to the “${FOLDER_NAME}” folder in your Drive and read it back.`,
      });
    } catch (error) {
      setPhase(failure(error));
    }
  }

  function clearLog() {
    logRef.current = [];
    setLog([]);
    store.setSetting(TRIAL_LOG_SETTING, []).catch(() => undefined);
  }

  const busy = phase.name === 'working';
  // An expired token is found out by the next Drive call, which answers 401 (see `failure`).
  const signedIn = token !== undefined;

  return (
    <fieldset className="settings-group">
      <legend className="section-title">Google Drive (trial)</legend>
      <p className="lede">
        A trial of signing in to Google and writing one small file to a “{FOLDER_NAME}” folder in
        your Drive. It finds out whether this works on this device before backups are synced there.
        No logbook data is sent.
      </p>
      <p className="muted">
        Running as the {standalone ? 'home-screen app' : 'browser tab'}.
        {signedIn && token
          ? ` Signed in until about ${formatImportedAt(new Date(token.expiresAt).toISOString())}.`
          : ''}
      </p>
      {!hasClientId ? (
        <p className="muted">{ADVICE['no-client-id']}</p>
      ) : (
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void popupSignIn()}>
            Sign in with a Google window
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void redirectSignIn()}
          >
            Sign in by leaving this page
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !signedIn}
            onClick={() => void writeTest()}
          >
            Write a test file
          </button>
        </div>
      )}
      <div aria-live="polite" className="outcome-region">
        {phase.name === 'working' ? (
          <div className="outcome" role="status">
            <p className="outcome-title">{phase.step}</p>
            <progress className="progress" aria-label="Google progress" />
          </div>
        ) : null}
        {phase.name === 'ok' ? (
          <div className="outcome outcome--ok" role="status">
            <p className="outcome-title">{phase.title}</p>
            <p>{phase.detail}</p>
          </div>
        ) : null}
        {phase.name === 'failed' ? (
          <div className="outcome outcome--error" role="alert">
            <p className="outcome-title">{phase.title}</p>
            <p>{phase.detail}</p>
            <p>{phase.advice}</p>
          </div>
        ) : null}
      </div>
      {log.length > 0 ? (
        <details className="trial-log" open>
          <summary>What happened ({log.length})</summary>
          <ol aria-label="Sign-in record">
            {log.map((entry, i) => (
              <li key={i}>
                <span className="muted">{clock(entry.at)}</span> {entry.text}
              </li>
            ))}
          </ol>
          <p className="muted trial-agent">{navigator.userAgent}</p>
          <button type="button" className="btn btn-link" onClick={clearLog}>
            Clear this record
          </button>
        </details>
      ) : null}
    </fieldset>
  );
}

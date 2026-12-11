import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Backup } from '@core/backup';
import {
  createDriveApi,
  DriveError,
  loadAirports,
  loadSyncMemory,
  readDriveCopy,
  restoreFromDrive,
  syncWithDrive,
  type DriveApi,
  type MergeReport,
  type RestoreOutcome,
  type SyncOutcome,
} from '@storage/index';
import {
  clearRedirectResult,
  peekRedirectResult,
  redirectUri,
  startRedirectSignIn,
} from '../lib/googleRedirect';
import { GOOGLE_CLIENT_ID, signIn, SignInError, type GoogleToken } from '../lib/googleSignIn';
import { useStore } from '../store/StoreProvider';

/** The record of sign-ins and syncs, kept so a sign-in that leaves the page leaves a trace. */
export const SYNC_RECORD_SETTING = 'drive.record';
const RECORD_LIMIT = 40;
const TOKEN_KEY = 'flight-log.google-token';
const WINDOW_STARTED = 'Sign-in with a Google window started.';
/** Changes are gathered for this long before a sync, so a burst of edits is one upload. */
const SETTLE_MS = 5_000;
const EVERY_MS = 10 * 60_000;

export interface RecordEntry {
  /** UTC ISO instant. */
  at: string;
  text: string;
}

export type SyncState =
  | { kind: 'signed-out' }
  | { kind: 'idle' }
  | { kind: 'syncing' }
  | {
      kind: 'synced';
      at: string;
      keptCopy?: string;
      uploaded: boolean;
      /** Drive's copy had changes from another device, merged in. */
      merged?: MergeReport;
    }
  /** This device was just replaced with Drive's logbook. */
  | { kind: 'restored'; outcome: RestoreOutcome }
  | { kind: 'failed'; message: string; advice: string };

/** Something only the pilot can decide before syncing goes on. */
export type DriveChoice =
  /** This device is empty and Drive has a logbook. */
  | { kind: 'offer-restore'; remoteModified: string }
  /** The pilot asked to restore from Drive. */
  | { kind: 'restore' };

export interface DriveSync {
  /** False when the app was built without a Google client ID. */
  available: boolean;
  token: GoogleToken | undefined;
  state: SyncState;
  lastSyncedAt: string | undefined;
  choice: DriveChoice | undefined;
  record: RecordEntry[];
  signInWithWindow(): Promise<void>;
  signInByLeaving(): Promise<void>;
  signOut(): void;
  syncNow(): Promise<void>;
  askToRestore(): void;
  dismissChoice(): void;
  /** Drive's logbook, for showing what a restore would bring. */
  loadDriveCopy(): Promise<{ backup: Backup; modifiedTime: string } | undefined>;
  restore(copy: { backup: Backup; modifiedTime: string }): Promise<RestoreOutcome>;
  clearRecord(): void;
}

export interface DriveSyncDeps {
  driveFor: (token: () => string | undefined) => DriveApi;
  signInWithWindow: () => Promise<GoogleToken>;
  signInByLeaving: () => void;
  hasClientId: boolean;
  now: () => string;
}

const DEFAULT_DEPS: DriveSyncDeps = {
  driveFor: createDriveApi,
  signInWithWindow: signIn,
  signInByLeaving: startRedirectSignIn,
  hasClientId: GOOGLE_CLIENT_ID !== undefined,
  now: () => new Date().toISOString(),
};

const Context = createContext<DriveSync | undefined>(undefined);

export function useDriveSync(): DriveSync {
  const sync = useContext(Context);
  if (!sync) throw new Error('useDriveSync must be used inside a DriveSyncProvider');
  return sync;
}

const isRecord = (value: unknown): value is RecordEntry[] =>
  Array.isArray(value) &&
  value.every(
    (e) =>
      typeof e === 'object' &&
      e !== null &&
      typeof (e as RecordEntry).at === 'string' &&
      typeof (e as RecordEntry).text === 'string',
  );

/** A token kept for this browser session, so a reload within the hour stays signed in. */
function loadToken(): GoogleToken | undefined {
  try {
    const held = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null') as GoogleToken | null;
    return held && typeof held.accessToken === 'string' && held.expiresAt > Date.now()
      ? held
      : undefined;
  } catch {
    return undefined;
  }
}

function saveToken(token: GoogleToken | undefined) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(token));
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Only a reload loses it.
  }
}

/** What a merge did, in a line for the sync record. */
export function mergeText(report: MergeReport): string {
  const brought =
    report.fromRemote === 0
      ? 'Drive’s copy had nothing new for this device'
      : `brought in ${report.fromRemote === 1 ? '1 change' : `${report.fromRemote} changes`} from another device`;
  const conflicts = report.conflicts.length;
  const both =
    conflicts === 0
      ? ''
      : ` ${conflicts === 1 ? '1 record was' : `${conflicts} records were`} changed on both devices: ${report.conflicts
          .map(
            (c) =>
              `${c.part} ${c.key} (kept ${c.kept}’s${c.reason === 'newer' ? ', the newer' : ''})`,
          )
          .join('; ')}.`;
  return `Merged with Drive: ${brought}.${both}`;
}

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

const SIGN_IN_ADVICE: Record<string, string> = {
  'popup-blocked':
    'The browser did not allow Google’s window. Try “Sign in by leaving this page instead”.',
  'popup-closed':
    'The window closed before Google answered. Try again, or “Sign in by leaving this page instead”.',
  denied:
    'Google refused. While the Google Cloud project is unpublished, only its listed test users can sign in.',
  state: 'Start the sign-in again from this page.',
  'script-failed': 'Google’s sign-in needs the network. Check the connection and try again.',
};

/**
 * Keeps this device's data synced to the pilot's Google Drive while signed in: after changes
 * (gathered for a few seconds), every ten minutes, and when the app comes back to the front.
 * Signing in is the only thing that needs the pilot; an expired sign-in only pauses syncing.
 */
export function DriveSyncProvider({
  children,
  deps: given,
}: {
  children: ReactNode;
  deps?: Partial<DriveSyncDeps>;
}) {
  const store = useStore();
  const deps = useMemo(() => ({ ...DEFAULT_DEPS, ...given }), [given]);
  const [token, setTokenState] = useState<GoogleToken | undefined>(loadToken);
  const tokenRef = useRef(token);
  const [state, setState] = useState<SyncState>(() =>
    token ? { kind: 'idle' } : { kind: 'signed-out' },
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string>();
  const [choice, setChoice] = useState<DriveChoice>();
  const choiceRef = useRef<DriveChoice | undefined>(undefined);
  const [record, setRecord] = useState<RecordEntry[]>([]);
  const recordRef = useRef<RecordEntry[]>([]);
  const busy = useRef(false);
  const again = useRef(false);

  const note = useCallback(
    (text: string) => {
      const next = [...recordRef.current, { at: deps.now(), text }].slice(-RECORD_LIMIT);
      recordRef.current = next;
      setRecord(next);
      return store.setSetting(SYNC_RECORD_SETTING, next).catch(() => undefined);
    },
    [store, deps],
  );

  const setToken = useCallback((next: GoogleToken | undefined) => {
    tokenRef.current = next;
    saveToken(next);
    setTokenState(next);
    setState(next ? { kind: 'idle' } : { kind: 'signed-out' });
  }, []);

  const pick = useCallback((next: DriveChoice | undefined) => {
    choiceRef.current = next;
    setChoice(next);
  }, []);

  /** The Drive calls, reading the token at call time. Built per use; it is only closures. */
  const drive = useCallback(
    () =>
      deps.driveFor(() => {
        const held = tokenRef.current;
        return held && held.expiresAt > Date.now() ? held.accessToken : undefined;
      }),
    [deps],
  );

  const failed = useCallback(
    (error: unknown, doing: string) => {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof DriveError && error.status === 401) {
        void note(`${doing}: the Google sign-in has lapsed.`);
        setToken(undefined);
        return;
      }
      void note(`${doing} failed: ${message}`);
      setState({
        kind: 'failed',
        message,
        advice:
          error instanceof DriveError && error.status === 0
            ? 'No connection. It will try again when the app is next in use.'
            : error instanceof DriveError && error.status === 403
              ? 'Check that the Drive API is enabled in the Google Cloud project.'
              : 'It will try again after the next change, or use “Sync now”.',
      });
    },
    [note, setToken],
  );

  const settle = useCallback(
    (outcome: SyncOutcome) => {
      switch (outcome.kind) {
        case 'uploaded':
          setLastSyncedAt(outcome.at);
          setState({
            kind: 'synced',
            at: outcome.at,
            keptCopy: outcome.keptCopy,
            uploaded: true,
            merged: outcome.merged,
          });
          if (outcome.merged) void note(mergeText(outcome.merged));
          void note(
            outcome.keptCopy
              ? `Synced; the earlier copy is kept as backups/${outcome.keptCopy}.`
              : 'Synced.',
          );
          return;
        case 'unchanged':
          setLastSyncedAt(outcome.at);
          setState({ kind: 'synced', at: outcome.at, uploaded: false, merged: outcome.merged });
          if (outcome.merged) void note(mergeText(outcome.merged));
          return;
        case 'empty':
          setState({ kind: 'idle' });
          return;
        case 'offer-restore':
          setState({ kind: 'idle' });
          pick(outcome);
          void note('Drive has a logbook and this device is empty; offered to restore it.');
      }
    },
    [note, pick],
  );

  const run = useCallback(async () => {
    const held = tokenRef.current;
    if (!held || held.expiresAt <= Date.now()) {
      if (held) setToken(undefined);
      return;
    }
    if (choiceRef.current) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    setState({ kind: 'syncing' });
    try {
      settle(
        await syncWithDrive(store, drive(), {
          now: deps.now,
          airports: () => loadAirports().catch(() => undefined),
        }),
      );
    } catch (error) {
      failed(error, 'Sync');
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        void run();
      }
    }
  }, [store, drive, deps, settle, failed, setToken]);

  const accept = useCallback(
    (received: GoogleToken, how: string) => {
      setToken(received);
      void note(`${how}: signed in until ${clock(received.expiresAt)}.`);
      void run();
    },
    [setToken, note, run],
  );

  // On start: the record, the last sync, and the answer of a sign-in that left the page.
  useEffect(() => {
    let cancelled = false;
    const redirect = peekRedirectResult();
    void Promise.all([store.getSetting<unknown>(SYNC_RECORD_SETTING), loadSyncMemory(store)]).then(
      ([stored, memory]) => {
        if (cancelled) return;
        recordRef.current = isRecord(stored) ? stored : [];
        setRecord(recordRef.current);
        setLastSyncedAt(memory.lastSyncedAt);
        if (recordRef.current.at(-1)?.text === WINDOW_STARTED) {
          void note('The page was reloaded or reopened before Google answered.');
        }
        if (redirect) {
          clearRedirectResult();
          if (redirect.kind === 'token') accept(redirect.token, 'Back from Google');
          else {
            void note(`Back from Google with an error (${redirect.reason}): ${redirect.message}`);
            setState({
              kind: 'failed',
              message: redirect.message,
              advice: SIGN_IN_ADVICE[redirect.reason] ?? 'Try again.',
            });
          }
        } else if (tokenRef.current) {
          void run();
        }
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [store, note, accept, run]);

  // After changes, on a timer, and when the app comes back to the front.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(), SETTLE_MS);
    };
    const unsubscribe = store.subscribe(soon);
    const every = setInterval(() => void run(), EVERY_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      clearInterval(every);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [store, run]);

  // A sign-in ends on its own after about an hour.
  useEffect(() => {
    if (!token) return;
    const left = token.expiresAt - Date.now();
    const timer = setTimeout(() => setToken(undefined), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [token, setToken]);

  const loadDriveCopy = useCallback(() => readDriveCopy(drive()), [drive]);

  const value: DriveSync = {
    available: deps.hasClientId,
    token,
    state,
    lastSyncedAt,
    choice,
    record,
    async signInWithWindow() {
      await note(WINDOW_STARTED);
      try {
        accept(await deps.signInWithWindow(), 'Google window');
      } catch (error) {
        const reason = error instanceof SignInError ? error.reason : 'error';
        const message = error instanceof Error ? error.message : String(error);
        void note(`Sign-in failed (${reason}): ${message}`);
        setState({ kind: 'failed', message, advice: SIGN_IN_ADVICE[reason] ?? 'Try again.' });
      }
    },
    async signInByLeaving() {
      await note(
        `Leaving for Google; it should send this page back to ${redirectUri(location.origin)}`,
      );
      try {
        deps.signInByLeaving();
      } catch (error) {
        failed(error, 'Sign-in');
      }
    },
    signOut() {
      setToken(undefined);
      void note('Signed out on this device.');
    },
    syncNow: run,
    askToRestore() {
      pick({ kind: 'restore' });
    },
    dismissChoice() {
      pick(undefined);
    },
    loadDriveCopy,
    async restore(copy) {
      const airports = await loadAirports();
      const outcome = await restoreFromDrive(store, copy, { airports, now: deps.now });
      pick(undefined);
      const memory = await loadSyncMemory(store);
      setLastSyncedAt(memory.lastSyncedAt);
      setState({ kind: 'restored', outcome });
      void note('Restored this device from Drive.');
      return outcome;
    },
    clearRecord() {
      recordRef.current = [];
      setRecord([]);
      store.setSetting(SYNC_RECORD_SETTING, []).catch(() => undefined);
    },
  };

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * Google sign-in by sending the whole page to Google and back, instead of a popup. A popup
 * depends on the sign-in window being able to report back to the app's tab, which some
 * browsers (above all on iPad, and home-screen apps) do not allow. The redirect needs the
 * app's own address registered with Google as an "Authorised redirect URI".
 *
 * Google returns the token in the address fragment (`#access_token=…`). The app's router also
 * uses the fragment, so `takeRedirectResult` must run before the router starts.
 */
import { DRIVE_SCOPE, GOOGLE_CLIENT_ID, type GoogleToken } from './googleSignIn';

const STATE_KEY = 'flight-log.google-state';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
/** Where the app goes after a redirect sign-in. */
export const RETURN_ROUTE = '#/settings';

export type RedirectResult =
  | { kind: 'token'; token: GoogleToken }
  | { kind: 'error'; reason: 'denied' | 'state' | 'error'; message: string };

/** The address Google sends the pilot back to: the app's own root. */
export function redirectUri(origin: string): string {
  return `${origin}/`;
}

/** Google's sign-in address for a redirect sign-in. */
export function authorizationUrl(clientId: string, origin: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(origin),
    response_type: 'token',
    scope: DRIVE_SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  return `${AUTH_URL}?${params}`;
}

/**
 * Reads a fragment Google sent back. Undefined when the fragment is not from Google (the
 * ordinary `#/route` fragments of the app). `expectedState` is what was sent; a mismatch means
 * the answer was not for this tab's request and is refused.
 */
export function parseRedirectFragment(
  hash: string,
  expectedState: string | undefined,
  now: number,
): RedirectResult | undefined {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  if (body.startsWith('/')) return undefined;
  const params = new URLSearchParams(body);
  const token = params.get('access_token');
  const error = params.get('error');
  if (!token && !error) return undefined;
  if (!expectedState || params.get('state') !== expectedState) {
    return {
      kind: 'error',
      reason: 'state',
      message: 'Google’s answer did not match a sign-in started in this tab, so it was ignored.',
    };
  }
  if (error) {
    return {
      kind: 'error',
      reason: error === 'access_denied' ? 'denied' : 'error',
      message: params.get('error_description') || error,
    };
  }
  const seconds = Number(params.get('expires_in')) || 3600;
  return {
    kind: 'token',
    token: { accessToken: token as string, expiresAt: now + (seconds - 60) * 1000 },
  };
}

let taken: RedirectResult | undefined;

/**
 * At page start: if Google has just sent the pilot back, keep its answer, clear the token out
 * of the address bar and history, and point the router at Settings. Call before rendering.
 */
export function takeRedirectResult(): void {
  let expected: string | undefined;
  try {
    expected = sessionStorage.getItem(STATE_KEY) ?? undefined;
  } catch {
    expected = undefined;
  }
  const result = parseRedirectFragment(window.location.hash, expected, Date.now());
  if (!result) return;
  taken = result;
  try {
    sessionStorage.removeItem(STATE_KEY);
  } catch {
    // Nothing to clear.
  }
  window.history.replaceState(null, '', `${window.location.pathname}${RETURN_ROUTE}`);
}

/** The answer `takeRedirectResult` kept, if it has not been dealt with yet. */
export function peekRedirectResult(): RedirectResult | undefined {
  return taken;
}

/** Marks the kept answer as dealt with. */
export function clearRedirectResult(): void {
  taken = undefined;
}

/** Sends the page to Google. */
export function startRedirectSignIn(clientId: string | undefined = GOOGLE_CLIENT_ID): void {
  if (!clientId) throw new Error('This copy of the app has no Google client ID.');
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem(STATE_KEY, state);
  window.location.assign(authorizationUrl(clientId, window.location.origin, state));
}

import { afterEach, describe, expect, it } from 'vitest';
import {
  authorizationUrl,
  clearRedirectResult,
  parseRedirectFragment,
  peekRedirectResult,
  redirectUri,
  takeRedirectResult,
} from './googleRedirect';

afterEach(() => {
  clearRedirectResult();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('authorizationUrl', () => {
  it('asks for a token for drive.file, sent back to the app root', () => {
    const url = new URL(authorizationUrl('cid', 'https://flight-log.up.railway.app', 'st'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid',
      redirect_uri: 'https://flight-log.up.railway.app/',
      response_type: 'token',
      scope: 'https://www.googleapis.com/auth/drive.file',
      include_granted_scopes: 'true',
      state: 'st',
    });
    expect(redirectUri('http://localhost:5173')).toBe('http://localhost:5173/');
  });
});

describe('parseRedirectFragment', () => {
  it('ignores the app’s own routes and empty fragments', () => {
    for (const hash of ['', '#', '#/', '#/settings', '#/entry/abc?x=1']) {
      expect(parseRedirectFragment(hash, 's', 0)).toBeUndefined();
    }
  });

  it('reads a token, expiring a minute early', () => {
    expect(
      parseRedirectFragment(
        '#access_token=abc&token_type=Bearer&expires_in=3599&state=s',
        's',
        1000,
      ),
    ).toEqual({ kind: 'token', token: { accessToken: 'abc', expiresAt: 1000 + 3539_000 } });
  });

  it('refuses an answer for another request', () => {
    expect(parseRedirectFragment('#access_token=abc&state=other', 's', 0)).toMatchObject({
      kind: 'error',
      reason: 'state',
    });
    expect(parseRedirectFragment('#access_token=abc&state=s', undefined, 0)).toMatchObject({
      kind: 'error',
      reason: 'state',
    });
  });

  it('reads an error', () => {
    expect(parseRedirectFragment('#error=access_denied&state=s', 's', 0)).toEqual({
      kind: 'error',
      reason: 'denied',
      message: 'access_denied',
    });
    expect(
      parseRedirectFragment('#error=server_error&error_description=Oops&state=s', 's', 0),
    ).toEqual({ kind: 'error', reason: 'error', message: 'Oops' });
  });
});

describe('takeRedirectResult', () => {
  it('keeps the answer, wipes the token from the address and goes to Settings', () => {
    sessionStorage.setItem('flight-log.google-state', 's');
    window.history.replaceState(null, '', '/#access_token=secret&expires_in=3600&state=s');
    takeRedirectResult();
    expect(window.location.href).not.toContain('secret');
    expect(window.location.hash).toBe('#/settings');
    expect(peekRedirectResult()).toMatchObject({ kind: 'token' });
    expect(sessionStorage.getItem('flight-log.google-state')).toBeNull();
  });

  it('leaves an ordinary address alone', () => {
    window.history.replaceState(null, '', '/#/report');
    takeRedirectResult();
    expect(window.location.hash).toBe('#/report');
    expect(peekRedirectResult()).toBeUndefined();
  });
});

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDrive, DriveError } from '@storage/index';
import { clearRedirectResult, takeRedirectResult } from '../lib/googleRedirect';
import { SignInError, type GoogleToken } from '../lib/googleSignIn';
import { StoreProvider } from '../store/StoreProvider';
import { createMemoryStore } from '../test/memoryStore';
import { DriveTrial, TRIAL_LOG_SETTING, type TrialLogEntry } from './DriveTrial';

const token = (): GoogleToken => ({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000 });
const POPUP = 'Sign in with a Google window';
const REDIRECT = 'Sign in by leaving this page';

function mount(ui: ReactElement, store = createMemoryStore()) {
  render(<StoreProvider store={store}>{ui}</StoreProvider>);
  return store;
}

const recordOf = (store: ReturnType<typeof createMemoryStore>) =>
  (store.settings.get(TRIAL_LOG_SETTING) as TrialLogEntry[] | undefined)?.map((e) => e.text) ?? [];

afterEach(() => {
  clearRedirectResult();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Drive trial', () => {
  it('signs in with a window, writes the test file, reads it back and keeps a record', async () => {
    const user = userEvent.setup();
    const drive = createMemoryDrive();
    const store = mount(
      <DriveTrial hasClientId driveFor={() => drive} signInWith={async () => token()} />,
    );
    expect(screen.getByRole('button', { name: 'Write a test file' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: POPUP }));
    await user.click(await screen.findByRole('button', { name: 'Write a test file' }));
    expect(await screen.findByText('Google Drive works from here.')).toBeVisible();
    expect([...drive.files.values()][0]?.file.name).toBe('sign-in-test.json');
    expect(recordOf(store)).toEqual([
      'Sign-in with a Google window started.',
      expect.stringMatching(/^Google window: Google gave access until /),
      'Wrote and read back sign-in-test.json in “Flight Log”.',
    ]);
    const list = screen.getByRole('list', { name: 'Sign-in record' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  });

  it('records why a window sign-in failed', async () => {
    const user = userEvent.setup();
    const signInWith = vi.fn().mockRejectedValue(new SignInError('popup-closed', 'Popup closed'));
    const store = mount(
      <DriveTrial hasClientId driveFor={() => createMemoryDrive()} signInWith={signInWith} />,
    );
    await user.click(screen.getByRole('button', { name: POPUP }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Signing in to Google did not work.');
    expect(alert).toHaveTextContent('Sign in by leaving this page');
    expect(recordOf(store).at(-1)).toBe('Sign-in failed (popup-closed): Popup closed');
  });

  it('notes an attempt the page did not live to see answered', async () => {
    const store = createMemoryStore();
    store.settings.set(TRIAL_LOG_SETTING, [
      { at: '2026-11-29T10:00:00Z', text: 'Sign-in with a Google window started.' },
    ]);
    mount(<DriveTrial hasClientId signInWith={async () => token()} />, store);
    expect(
      await screen.findByText(/The page was reloaded or reopened before Google answered/),
    ).toBeVisible();
  });

  it('starts a redirect sign-in after recording it', async () => {
    const user = userEvent.setup();
    const redirectWith = vi.fn();
    const store = mount(<DriveTrial hasClientId redirectWith={redirectWith} />);
    await user.click(screen.getByRole('button', { name: REDIRECT }));
    expect(redirectWith).toHaveBeenCalledOnce();
    expect(recordOf(store)[0]).toMatch(/^Leaving for Google; it should send this page back to /);
  });

  it('takes the token Google sent back, and records it', async () => {
    sessionStorage.setItem('flight-log.google-state', 's1');
    window.history.replaceState(null, '', '/#access_token=abc&expires_in=3600&state=s1');
    takeRedirectResult();
    expect(window.location.hash).toBe('#/settings');
    const drive = createMemoryDrive();
    const store = mount(<DriveTrial hasClientId driveFor={() => drive} />);
    expect(await screen.findByText(/Signed in until about/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Write a test file' })).toBeEnabled();
    expect(recordOf(store)[0]).toMatch(/^Back from Google: Google gave access until /);
  });

  it('shows an error Google sent back', async () => {
    sessionStorage.setItem('flight-log.google-state', 's1');
    window.history.replaceState(null, '', '/#error=access_denied&state=s1');
    takeRedirectResult();
    mount(<DriveTrial hasClientId />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('access_denied');
    expect(alert).toHaveTextContent('test user');
  });

  it('asks for a new sign-in when Drive says the old one lapsed', async () => {
    const user = userEvent.setup();
    const drive = createMemoryDrive();
    drive.ensureFolder = async () => {
      throw new DriveError(401, 'Invalid credentials');
    };
    mount(<DriveTrial hasClientId driveFor={() => drive} signInWith={async () => token()} />);
    await user.click(screen.getByRole('button', { name: POPUP }));
    await user.click(await screen.findByRole('button', { name: 'Write a test file' }));
    expect(await screen.findByText('The Google sign-in has lapsed.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Write a test file' })).toBeDisabled();
  });

  it('points at the Drive API setting on a 403', async () => {
    const user = userEvent.setup();
    const drive = createMemoryDrive();
    drive.ensureFolder = async () => {
      throw new DriveError(403, 'Drive API has not been used');
    };
    mount(<DriveTrial hasClientId driveFor={() => drive} signInWith={async () => token()} />);
    await user.click(screen.getByRole('button', { name: POPUP }));
    await user.click(await screen.findByRole('button', { name: 'Write a test file' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Drive API is enabled');
  });

  it('clears the record', async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    store.settings.set(TRIAL_LOG_SETTING, [{ at: '2026-11-29T10:00:00Z', text: 'Something.' }]);
    mount(<DriveTrial hasClientId />, store);
    await user.click(await screen.findByRole('button', { name: 'Clear this record' }));
    expect(screen.queryByRole('list', { name: 'Sign-in record' })).toBeNull();
    expect(store.settings.get(TRIAL_LOG_SETTING)).toEqual([]);
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBackup } from '@core/backup';
import { createMemoryDrive, DriveError, importFile } from '@storage/index';
import SAMPLE from '../../../fixtures/backup/v1.json?raw';
import logtenText from '../../../fixtures/pair/logten.txt?raw';
import { clearRedirectResult, takeRedirectResult } from '../lib/googleRedirect';
import type { GoogleToken } from '../lib/googleSignIn';
import { StoreProvider } from '../store/StoreProvider';
import {
  DriveSyncProvider,
  SYNC_RECORD_SETTING,
  type DriveSyncDeps,
} from '../sync/DriveSyncProvider';
import { createMemoryStore } from '../test/memoryStore';
import { DriveSettings } from './DriveSettings';

vi.mock('@storage/airportsLoader', async () => {
  const { lookup } = await import('@core/validation/testing');
  return { loadAirports: async () => lookup };
});

const token = (): GoogleToken => ({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000 });

function mount(
  store = createMemoryStore(),
  deps: Partial<DriveSyncDeps> = {},
  drive: ReturnType<typeof createMemoryDrive> = createMemoryDrive(),
) {
  const onRestored = vi.fn();
  render(
    <StoreProvider store={store}>
      <DriveSyncProvider
        deps={{
          hasClientId: true,
          driveFor: () => drive,
          signInWithWindow: async () => token(),
          signInByLeaving: vi.fn(),
          ...deps,
        }}
      >
        <DriveSettings onRestored={onRestored} />
      </DriveSyncProvider>
    </StoreProvider>,
  );
  return { store, drive, onRestored };
}

async function withLogbook() {
  const store = createMemoryStore();
  await importFile(
    store,
    { name: 'logten.txt', text: logtenText },
    { now: () => '2026-11-28T09:00:00Z' },
  );
  return store;
}

/** A Drive that already holds the sample logbook, as another device left it. */
async function driveWithSample() {
  const drive = createMemoryDrive(() => '2026-11-28T08:00:00.000Z');
  await drive.putFile(await drive.ensureFolder(), 'logbook.json', SAMPLE);
  return drive;
}

const remoteSources = (drive: ReturnType<typeof createMemoryDrive>) => {
  const held = [...drive.files.entries()].find(([key]) => key.endsWith('/logbook.json'));
  const parsed = parseBackup(held?.[1].text ?? '');
  return parsed.ok ? parsed.backup.sources.map((s) => s.fileName) : [];
};

afterEach(() => {
  clearRedirectResult();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('Google Drive in settings', () => {
  it('offers sign-in when signed out', async () => {
    mount();
    expect(screen.getByText(/Not synced from this device yet/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
  });

  it('signs in by leaving the page', async () => {
    const user = userEvent.setup();
    const signInByLeaving = vi.fn();
    const { store } = mount(createMemoryStore(), { signInByLeaving });
    await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(signInByLeaving).toHaveBeenCalledOnce();
    expect(store.settings.get(SYNC_RECORD_SETTING)).toEqual([
      expect.objectContaining({ text: expect.stringMatching(/^Leaving for Google/) }),
    ]);
  });

  it('syncs as soon as it is signed in, and again on request after a change', async () => {
    const user = userEvent.setup();
    const store = await withLogbook();
    const { drive } = mount(store);
    await user.click(screen.getByRole('button', { name: 'Use a Google window instead' }));
    expect(await screen.findByText(/^Synced at /)).toBeVisible();
    expect(remoteSources(drive)).toEqual(['logten.txt']);
    expect(screen.getByText(/Last synced from this device:/)).toBeVisible();

    await store.saveProfileDoc('pilot', {
      name: 'Pat Example',
      certificates: [],
      medical: { class: '' },
    });
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(
      await screen.findByText(/^Synced at .*kept as backups\/logbook-\d{4}-\d{2}-\d{2}\.json/),
    ).toBeVisible();
  });

  it('takes a sign-in Google sent back, and syncs', async () => {
    sessionStorage.setItem('flight-log.google-state', 's1');
    window.history.replaceState(null, '', '/#access_token=abc&expires_in=3600&state=s1');
    takeRedirectResult();
    const { drive } = mount(await withLogbook());
    expect(await screen.findByText(/^Synced at /)).toBeVisible();
    expect(remoteSources(drive)).toEqual(['logten.txt']);
  });

  it('stays signed in across a reload within the hour', async () => {
    sessionStorage.setItem('flight-log.google-token', JSON.stringify(token()));
    mount(await withLogbook());
    expect(await screen.findByRole('button', { name: 'Sync now' })).toBeVisible();
    expect(await screen.findByText(/^Synced at /)).toBeVisible();
  });

  it('offers Drive’s logbook to an empty device, and restores it', async () => {
    const user = userEvent.setup();
    const drive = await driveWithSample();
    const { store, onRestored } = mount(createMemoryStore(), {}, drive);
    await user.click(screen.getByRole('button', { name: 'Use a Google window instead' }));
    const panel = await screen.findByRole('alertdialog', {
      name: 'Google Drive has a logbook. Put it on this device?',
    });
    expect(await within(panel).findByText(/2 audit decisions/)).toBeVisible();
    await user.click(
      within(panel).getByRole('button', { name: 'Put Drive’s logbook on this device' }),
    );
    expect(await screen.findByText('Restored from Google Drive')).toBeVisible();
    expect((await store.listBooks()).map((b) => b.book)).toEqual(['main', 'logten', 'foreflight']);
    expect(onRestored).toHaveBeenCalledOnce();
    // Nothing new to upload afterwards.
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect([...drive.files.keys()].filter((k) => k.includes('logbook-'))).toEqual([]);
  });

  it('pauses on a conflict, and keeps this device’s when asked, saving Drive’s first', async () => {
    const user = userEvent.setup();
    const drive = await driveWithSample();
    mount(await withLogbook(), {}, drive);
    await user.click(screen.getByRole('button', { name: 'Use a Google window instead' }));
    const panel = await screen.findByRole('alertdialog', {
      name: 'The logbook on Google Drive was changed elsewhere.',
    });
    expect(remoteSources(drive)).toEqual(['logten.txt', 'foreflight.csv']);
    await user.click(
      within(panel).getByRole('button', { name: 'Keep this device’s, and upload it' }),
    );
    expect(
      await screen.findByText(/^Synced at .*kept as backups\/logbook-2026-11-28-0800\.json/),
    ).toBeVisible();
    expect(remoteSources(drive)).toEqual(['logten.txt']);
  });

  it('can leave a conflict for later without touching Drive', async () => {
    const user = userEvent.setup();
    const drive = await driveWithSample();
    mount(await withLogbook(), {}, drive);
    await user.click(screen.getByRole('button', { name: 'Use a Google window instead' }));
    await user.click(await screen.findByRole('button', { name: 'Decide later' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(remoteSources(drive)).toEqual(['logten.txt', 'foreflight.csv']);
  });

  it('signs out when Google says the sign-in lapsed', async () => {
    const user = userEvent.setup();
    const drive = createMemoryDrive();
    drive.ensureFolder = async () => {
      throw new DriveError(401, 'Invalid credentials');
    };
    mount(await withLogbook(), {}, drive);
    await user.click(screen.getByRole('button', { name: 'Use a Google window instead' }));
    expect(await screen.findByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    expect(screen.getByText(/Not signed in/)).toBeVisible();
  });

  it('says when Drive cannot be reached, and keeps the sign-in', async () => {
    const user = userEvent.setup();
    const drive = createMemoryDrive();
    drive.ensureFolder = async () => {
      throw new DriveError(0, 'Google Drive could not be reached.');
    };
    mount(await withLogbook(), {}, drive);
    await user.click(screen.getByRole('button', { name: 'Use a Google window instead' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection');
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeVisible();
  });

  it('syncs on its own a few seconds after a change', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      sessionStorage.setItem('flight-log.google-token', JSON.stringify(token()));
      const store = await withLogbook();
      const { drive } = mount(store);
      await screen.findByText(/^Synced at /);
      const before = drive.files.size;
      await store.putDecisions([
        { kind: 'bulk', pattern: 'rounding', choice: 'a', decidedAt: '2026-11-29T10:00:00Z' },
      ]);
      await vi.advanceTimersByTimeAsync(6_000);
      await waitFor(() => expect(drive.files.size).toBe(before + 1));
      expect([...drive.files.keys()].some((k) => /logbook-\d{4}-\d{2}-\d{2}\.json$/.test(k))).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryDrive } from '@storage/index';
import { StoreProvider } from '../store/StoreProvider';
import { DriveSyncProvider, type DriveSyncDeps } from '../sync/DriveSyncProvider';
import { createMemoryStore } from '../test/memoryStore';
import { SyncStatus, syncSummary } from './SyncStatus';

const NOW = new Date('2026-12-07T15:00:00');
const today = new Date('2026-12-07T14:05:00').toISOString();
const earlier = new Date('2026-12-01T09:00:00').toISOString();

describe('syncSummary', () => {
  it('says when the last sync was: a time today, else a date', () => {
    const sync = { state: { kind: 'synced', at: today, uploaded: true } as const };
    const at = new Date(today).toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(syncSummary({ ...sync, lastSyncedAt: today, choice: undefined }, NOW)).toMatchObject({
      text: `Synced ${at}`,
      tone: 'ok',
    });
    const day = new Date(earlier).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    expect(
      syncSummary({ state: { kind: 'idle' }, lastSyncedAt: earlier, choice: undefined }, NOW),
    ).toMatchObject({ text: `Synced ${day}` });
  });

  it('warns when signed out, waiting for a choice, or failed', () => {
    expect(
      syncSummary({ state: { kind: 'signed-out' }, lastSyncedAt: undefined, choice: undefined }),
    ).toMatchObject({ text: 'Not syncing', tone: 'warning' });
    expect(
      syncSummary({
        state: { kind: 'idle' },
        lastSyncedAt: undefined,
        choice: { kind: 'offer-restore', remoteModified: earlier },
      }),
    ).toMatchObject({ text: 'Sync waiting', tone: 'warning' });
    expect(
      syncSummary({
        state: { kind: 'failed', message: 'Offline.', advice: 'Try later.' },
        lastSyncedAt: undefined,
        choice: undefined,
      }),
    ).toMatchObject({ text: 'Sync failed', detail: 'Offline. Try later.', tone: 'error' });
  });
});

function mount(deps: Partial<DriveSyncDeps>) {
  render(
    <MemoryRouter>
      <StoreProvider store={createMemoryStore()}>
        <DriveSyncProvider
          deps={{
            driveFor: () => createMemoryDrive(),
            signInWithWindow: async () => ({ accessToken: 't', expiresAt: Date.now() + 3_600_000 }),
            signInByLeaving: vi.fn(),
            ...deps,
          }}
        >
          <SyncStatus />
        </DriveSyncProvider>
      </StoreProvider>
    </MemoryRouter>,
  );
}

describe('SyncStatus', () => {
  it('is not shown when the app has no Google sign-in', () => {
    mount({ hasClientId: false });
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says it is not syncing while signed out, and links to Settings', async () => {
    sessionStorage.clear();
    mount({ hasClientId: true });
    const link = await screen.findByRole('link', { name: /^Not syncing\./ });
    expect(link).toHaveAttribute('href', '/settings');
    await userEvent.setup().hover(link);
    expect(link).toHaveAttribute('title', expect.stringContaining('Signed out of Google Drive'));
  });
});

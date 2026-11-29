import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeAirframe, makeEntry, makeLogbook, makeType } from '@core/validation/testing';
import { createMemoryStore } from '../test/memoryStore';
import { renderApp } from '../test/render';

vi.mock('@storage/airportsLoader', async () => {
  const { lookup } = await import('@core/validation/testing');
  return { loadAirports: async () => lookup };
});

const employmentSection = () => screen.getByRole('group', { name: 'Employment' }) as HTMLElement;
const airlinesSection = () => screen.getByRole('group', { name: 'Airlines' }) as HTMLElement;

describe('employment', () => {
  it('adds a job, shows its partners, edits them and removes the job', async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    renderApp(store, '/settings');
    await user.click(await screen.findByRole('button', { name: 'Add a job' }));
    const form = screen.getByRole('form', { name: 'Job' });
    await user.selectOptions(within(form).getByLabelText('Airline'), 'SKW');
    await user.type(within(form).getByLabelText('First day'), '2021-07-15');
    await user.selectOptions(within(form).getByLabelText('Usual seat'), 'PIC');
    await user.click(within(form).getByRole('button', { name: 'Save job' }));

    await waitFor(async () =>
      expect(await store.loadProfileDoc('employment')).toEqual([
        expect.objectContaining({ airline: 'SKW', from: '2021-07-15', seat: 'PIC', rule: '121' }),
      ]),
    );
    const section = employmentSection();
    expect(within(section).getByText(/15 Jul 2021 – present/)).toBeVisible();
    expect(within(section).getByText(/flies for AA, AS, DL, UA/)).toBeVisible();

    await user.click(within(section).getByRole('button', { name: 'Edit' }));
    await user.type(within(section).getByLabelText(/Partners flown for/), 'dl, ua');
    await user.click(within(section).getByRole('button', { name: 'Save job' }));
    expect(await within(section).findByText(/flies for DL, UA/)).toBeVisible();
    expect(await store.loadProfileDoc('employment')).toEqual([
      expect.objectContaining({ partners: ['DL', 'UA'] }),
    ]);

    await user.click(within(section).getByRole('button', { name: 'Remove SkyWest Airlines' }));
    await user.click(within(section).getByRole('button', { name: 'Remove' }));
    expect(await within(section).findByText('No jobs yet.')).toBeVisible();
    expect(await store.loadProfileDoc('employment')).toEqual([]);
  });

  it('refuses a job without an airline, or ending before it starts', async () => {
    const user = userEvent.setup();
    renderApp(createMemoryStore(), '/settings');
    await user.click(await screen.findByRole('button', { name: 'Add a job' }));
    const form = screen.getByRole('form', { name: 'Job' });
    await user.click(within(form).getByRole('button', { name: 'Save job' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Choose the airline.');
    await user.selectOptions(within(form).getByLabelText('Airline'), 'SKW');
    await user.type(within(form).getByLabelText('First day'), '2021-07-15');
    await user.type(within(form).getByLabelText('Last day'), '2020-01-01');
    await user.click(within(form).getByRole('button', { name: 'Save job' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('before the first day');
  });
});

describe('airlines', () => {
  it('adds an airline that the employment form then offers', async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    renderApp(store, '/settings');
    const section = await waitFor(airlinesSection);
    await user.click(within(section).getByRole('button', { name: 'Add an airline' }));
    const form = within(section).getByRole('form', { name: 'Airline' });
    await user.type(within(form).getByLabelText('Name'), 'Example Regional');
    await user.type(within(form).getByLabelText('ICAO code'), 'xmp');
    await user.type(within(form).getByLabelText('IATA code'), 'x9');
    await user.type(within(form).getByLabelText(/Flies for/), 'dl aa');
    await user.click(within(form).getByRole('button', { name: 'Save airline' }));
    await waitFor(async () =>
      expect(await store.loadProfileDoc('airlines')).toEqual([
        { icao: 'XMP', iata: 'X9', name: 'Example Regional', partners: ['DL', 'AA'] },
      ]),
    );
    expect(within(section).getByText(/1 added or changed by you/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add a job' }));
    expect(screen.getByRole('option', { name: 'Example Regional (XMP)' })).toBeInTheDocument();
  });

  it('corrects a starter airline’s partners, and undoes the change', async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    renderApp(store, '/settings');
    const section = await waitFor(airlinesSection);
    await user.click(within(section).getByRole('button', { name: 'Edit SkyWest Airlines' }));
    const partners = within(section).getByLabelText(/Flies for/);
    expect(partners).toHaveValue('AA, AS, DL, UA');
    await user.clear(partners);
    await user.type(partners, 'DL, UA, AA');
    await user.click(within(section).getByRole('button', { name: 'Save airline' }));
    expect(await within(section).findByText('Flies for DL, UA, AA')).toBeInTheDocument();
    expect(within(section).getByText('changed')).toBeInTheDocument();

    await user.click(
      within(section).getByRole('button', { name: 'Undo changes to SkyWest Airlines' }),
    );
    expect(await within(section).findByText('Flies for AA, AS, DL, UA')).toBeInTheDocument();
    expect(await store.loadProfileDoc('airlines')).toEqual([]);
  });

  it('refuses a duplicate or malformed code', async () => {
    const user = userEvent.setup();
    renderApp(createMemoryStore(), '/settings');
    const section = await waitFor(airlinesSection);
    await user.click(within(section).getByRole('button', { name: 'Add an airline' }));
    const form = within(section).getByRole('form', { name: 'Airline' });
    await user.type(within(form).getByLabelText('Name'), 'Again');
    await user.type(within(form).getByLabelText('ICAO code'), 'SKW');
    await user.click(within(form).getByRole('button', { name: 'Save airline' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('SKW is already in the list');
    await user.clear(within(form).getByLabelText('ICAO code'));
    await user.type(within(form).getByLabelText('ICAO code'), 'S1');
    await user.click(within(form).getByRole('button', { name: 'Save airline' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('three letters');
  });
});

describe('flight numbers and the entry form', () => {
  it('shows a partner’s code on one line or stacked, as chosen', async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    renderApp(store, '/settings');
    expect(await screen.findByRole('radio', { name: /On one line/ })).toBeChecked();
    expect(screen.getByText('SKW(DL) 5123')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Partner’s code small above/ }));
    await waitFor(() => expect(store.settings.get('app.marketingStyle')).toBe('stacked'));
    expect(screen.getByLabelText('SKW(DL) 5123').tagName).toBe('RUBY');
  });

  it('switches optional parts of a profile’s form', async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    renderApp(store, '/settings');
    const airline = await screen.findByRole('group', { name: 'Airline' });
    const cabin = within(airline).getByRole('checkbox', { name: 'Flight attendants' });
    expect(cabin).not.toBeChecked();
    expect(within(airline).queryByRole('checkbox', { name: 'Flight number' })).toBeNull();
    await user.click(cabin);
    await waitFor(async () =>
      expect(await store.loadProfileDoc('profileSettings')).toEqual({
        airline: { crewCabin: true },
      }),
    );
    const ga = screen.getByRole('group', { name: 'General aviation' });
    expect(within(ga).getByRole('checkbox', { name: 'Route' })).toBeChecked();
  });

  it('shows and finds a regional flight by its partner’s number in the logbook', async () => {
    const user = userEvent.setup();
    const store = createMemoryStore();
    await store.replaceBook(
      'main',
      makeLogbook({
        aircraftTypes: [makeType({ id: 'CRJ-700' })],
        airframes: [
          makeAirframe({
            id: 'a1',
            registrations: [{ value: 'N700SK' }],
            configurations: [{ value: 'CRJ-700' }],
          }),
        ],
        entries: [
          makeEntry({
            id: 'e1',
            airframeId: 'a1',
            rule: '121',
            flightNumber: 'SKW5123',
            marketingCarrier: 'DL',
          }),
          makeEntry({
            id: 'e2',
            airframeId: 'a1',
            rule: '121',
            date: '2025-06-23',
            flightNumber: 'SKW5124',
          }),
        ],
      }),
      { updatedAt: '2025-01-01T00:00:00Z', issues: [], notes: [] },
    );
    renderApp(store, '/');
    expect(await screen.findByText('SKW(DL) 5123')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox'), 'DL 5123');
    await waitFor(() => expect(screen.queryByText('SKW 5124')).toBeNull());
    expect(screen.getByText('SKW(DL) 5123')).toBeInTheDocument();
  });
});

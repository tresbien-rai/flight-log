import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAirframe, makeEntry, makeLogbook, makeType } from '@core/validation/testing';
import { readMainBook } from '@storage/index';
import { createMemoryStore } from '../test/memoryStore';
import { renderApp } from '../test/render';

vi.mock('@storage/airportsLoader', async () => {
  const airports = [
    {
      ident: 'KSLC',
      iata: 'SLC',
      name: 'Salt Lake City Intl',
      lat: 40.79,
      lon: -111.98,
      tz: 'America/Denver',
    },
    {
      ident: 'KLAX',
      iata: 'LAX',
      name: 'Los Angeles Intl',
      lat: 33.94,
      lon: -118.41,
      tz: 'America/Los_Angeles',
    },
  ];
  const lookup = (id: string) =>
    airports.find((a) => a.ident === id.toUpperCase() || a.iata === id.toUpperCase());
  return { loadAirports: async () => lookup };
});

afterEach(() => {
  vi.useRealTimers();
});

const JOB = { id: 'j', airline: 'SKW', from: '2021-07-15', seat: 'PIC', rule: '121' };

async function storeWithFleet() {
  const store = createMemoryStore();
  await store.saveProfileDoc('employment', [JOB]);
  await store.replaceBook(
    'main',
    makeLogbook({
      aircraftTypes: [makeType({ id: 'CRJ-700' })],
      airframes: [
        makeAirframe({
          id: 'af:N700SK',
          registrations: [{ value: 'N700SK' }],
          configurations: [{ value: 'CRJ-700' }],
        }),
      ],
      people: [
        { id: 'p:example pat', name: 'Pat Example', givenName: 'Pat', familyName: 'Example' },
      ],
      entries: [],
    }),
    { updatedAt: '2026-01-01T00:00:00Z', issues: [], notes: [] },
  );
  return store;
}

const section = (name: string) => screen.getByRole('region', { name });

async function typeLeg(user: ReturnType<typeof userEvent.setup>) {
  const flight = await screen.findByRole('region', { name: 'Flight' });
  const date = within(flight).getByLabelText(/Date/);
  await user.clear(date);
  await user.type(date, '2026-06-30');
  await user.type(within(flight).getByLabelText('Flight number'), '5123');
  await user.selectOptions(within(flight).getByLabelText('Sold as'), 'DL');
  await user.type(within(flight).getByLabelText('Tail'), 'n700sk');
  await user.type(within(flight).getByLabelText('From'), 'slc');
  await user.type(within(flight).getByLabelText('To'), 'lax');
  const times = section('Times');
  await user.type(within(times).getByLabelText('Out'), '0030');
  await user.type(within(times).getByLabelText('Off'), '0042');
  await user.type(within(times).getByLabelText('On'), '0208');
  await user.type(within(times).getByLabelText('In'), '0215');
  await user.click(within(section('Flying')).getByRole('checkbox', { name: 'I was pilot flying' }));
}

describe('the airline entry form', () => {
  it('logs a leg and saves it to My logbook', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    renderApp(store, '/log/new');
    await typeLeg(user);

    const flight = section('Flight');
    expect(within(flight).getByText(/Logged as SKW\(DL\) 5123/)).toBeInTheDocument();
    expect(within(flight).getByText('Salt Lake City Intl')).toBeInTheDocument();
    expect(within(flight).getByLabelText('Type')).toHaveValue('CRJ-700');
    expect(within(section('Times')).getByText('18:30 local')).toBeInTheDocument();
    expect(within(section('Times')).getByText(/Block 1:45/)).toBeInTheDocument();
    expect(within(section('Flying')).getByText(/Day takeoff and day landing/)).toBeInTheDocument();

    await user.click(
      within(section('Approaches and go-arounds')).getByRole('button', { name: '+ ILS' }),
    );
    await user.type(screen.getByLabelText('Approach 1 runway'), '24r');
    await user.click(screen.getByRole('button', { name: '+ Go-around' }));
    await user.type(screen.getByLabelText('Go-around 1 reason'), 'Traffic on the runway');
    await user.click(within(section('Crew')).getByRole('button', { name: '+ Pilot' }));
    await user.type(screen.getByLabelText('Crew member 1 name'), 'Pat Example');
    await user.type(within(section('Time logged')).getByLabelText('Actual instrument'), '0.3');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();

    const book = await readMainBook(store);
    expect(book?.entries).toHaveLength(1);
    expect(book?.entries[0]).toMatchObject({
      kind: 'flight',
      date: '2026-06-30',
      rule: '121',
      operatorId: 'SKW',
      flightNumber: 'SKW5123',
      marketingCarrier: 'DL',
      airframeId: 'af:N700SK',
      from: 'KSLC',
      to: 'KLAX',
      seat: 'PIC',
      pilotFlying: true,
      out: '2026-07-01T00:30Z',
      in: '2026-07-01T02:15Z',
      durations: { total: 105, pic: 105, actualInstrument: 18 },
      dayTakeoffs: 1,
      landings: { dayFullStop: 1 },
      approaches: [{ type: 'ILS', runway: '24R', airport: 'KLAX' }],
      events: [{ kind: 'go-around', reason: 'Traffic on the runway' }],
      goArounds: 1,
      crew: [{ personId: 'p:example pat', role: 'SIC' }],
      source: { kind: 'manual' },
    });
    expect(store.settings.get('entry.draft')).toBeNull();
  });

  it('keeps Save off for an error the validation rules find, and lists warnings', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    const book = await readMainBook(store);
    const earlier = makeEntry({
      id: 'old',
      date: '2026-06-30',
      rule: '121',
      from: 'KSLC',
      to: 'KLAX',
      airframeId: 'af:N700SK',
      out: '2026-07-01T00:00Z',
      in: '2026-07-01T01:30Z',
      durations: { total: 90, pic: 90 },
    });
    await store.replaceBook(
      'main',
      { ...book!, entries: [earlier] },
      { updatedAt: '2026-01-01T00:00:00Z', issues: [], notes: [] },
    );
    renderApp(store, '/log/new');
    await typeLeg(user);

    const before = await screen.findByRole('list', { name: 'Before saving' });
    expect(within(before).getByText(/Flights overlap by 60 minutes/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    // Moved clear of the earlier flight, the leg can be saved; a warning stays listed.
    const times = section('Times');
    for (const [label, text] of [
      ['Out', '0230'],
      ['Off', '0242'],
      ['On', '0408'],
      ['In', '0415'],
    ] as const) {
      const input = within(times).getByLabelText(label);
      await user.clear(input);
      await user.type(input, text);
    }
    await user.type(within(section('Time logged')).getByLabelText('SIC'), '1:45');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    const worth = screen.getByRole('list', { name: 'Worth a look' });
    expect(within(worth).getByText('PIC and SIC not overlapping')).toBeInTheDocument();
  });

  it('starts the next leg and the return trip from the one just saved', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    renderApp(store, '/log/new');
    await typeLeg(user);
    await user.click(within(section('Crew')).getByRole('button', { name: '+ Pilot' }));
    await user.type(screen.getByLabelText('Crew member 1 name'), 'Pat Example');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Return trip' }));

    expect(await screen.findByRole('heading', { name: 'Return trip' })).toBeInTheDocument();
    const flight = section('Flight');
    expect(within(flight).getByLabelText('From')).toHaveValue('KLAX');
    expect(within(flight).getByLabelText('To')).toHaveValue('KSLC');
    expect(within(flight).getByLabelText('Tail')).toHaveValue('N700SK');
    expect(within(flight).getByLabelText('Sold as')).toHaveValue('DL');
    expect(within(flight).getByLabelText('Flight number')).toHaveValue('');
    expect(screen.getByLabelText('Crew member 1 name')).toHaveValue('Pat Example');
  });

  it('holds the save until the problems are fixed, and lists them', async () => {
    const user = userEvent.setup();
    renderApp(await storeWithFleet(), '/log/new');
    const save = await screen.findByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    const list = screen.getByRole('list', { name: 'Before saving' });
    expect(within(list).getByText('The aircraft is missing.')).toBeInTheDocument();
    expect(within(list).getByText('The departure airport is missing.')).toBeInTheDocument();
    await user.type(within(section('Times')).getByLabelText('Out'), '2599');
    expect(within(section('Times')).getByText(/four digits/)).toBeInTheDocument();
  });

  it('adds a new tail with its type, and records a converted one only when confirmed', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    renderApp(store, '/log/new');
    await typeLeg(user);
    const flight = section('Flight');
    await user.selectOptions(within(flight).getByLabelText('Type'), 'CRJ-550');
    const confirm = within(flight).getByRole('checkbox', { name: /Record it as a CRJ-550/ });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(confirm);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();
    const edits = await store.loadAircraftEdits();
    expect(edits.airframes['af:N700SK']?.configurations).toEqual([
      { value: 'CRJ-700', to: '2026-06-29' },
      { value: 'CRJ-550', from: '2026-06-30' },
    ]);
  });

  it('brings back an unsaved entry after the app is closed', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    const first = renderApp(store, '/log/new');
    await user.type(await screen.findByLabelText('Flight number'), '5123');
    await waitFor(() =>
      expect(store.settings.get('entry.draft')).toMatchObject({ flightNumber: '5123' }),
    );
    first.unmount();
    renderApp(store, '/log/new');
    expect(await screen.findByText(/Your unsaved entry is back/)).toBeInTheDocument();
    expect(screen.getByLabelText('Flight number')).toHaveValue('5123');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByLabelText('Flight number')).toHaveValue('');
  });

  it('is offered from an entry in My logbook as Next leg', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    await store.putInBook(
      'main',
      {
        entries: [
          makeEntry({ id: 'm1', rule: '121', from: 'KSLC', to: 'KLAX', airframeId: 'af:N700SK' }),
        ],
      },
      '2026-01-01T00:00:00Z',
    );
    await store.setSetting('app.selectedBook', 'main');
    renderApp(store, '/entry/m1');
    await user.click(await screen.findByRole('button', { name: 'Next leg' }));
    expect(await screen.findByRole('heading', { name: 'Next leg' })).toBeInTheDocument();
    expect(screen.getByLabelText('From')).toHaveValue('KLAX');
  });
});

describe('editing an entry', () => {
  /** A leg as the form would have saved it, put straight into My logbook. */
  const typedLeg = makeEntry({
    id: 'm-1',
    date: '2026-06-30',
    rule: '121',
    operatorId: 'SKW',
    flightNumber: 'SKW5123',
    marketingCarrier: 'DL',
    from: 'KSLC',
    to: 'KLAX',
    airframeId: 'af:N700SK',
    out: '2026-07-01T00:30Z',
    off: '2026-07-01T00:42Z',
    on: '2026-07-01T02:08Z',
    in: '2026-07-01T02:15Z',
    totalSource: 'block',
    seat: 'PIC',
    pilotFlying: true,
    durations: { total: 105, pic: 105, crossCountry: 105, crossCountry50: 105 },
    remarks: 'Smooth',
  });

  async function storeWith(...entries: ReturnType<typeof makeEntry>[]) {
    const store = await storeWithFleet();
    const book = await readMainBook(store);
    await store.replaceBook(
      'main',
      { ...book!, entries },
      { updatedAt: '2026-01-01T00:00:00Z', issues: [], notes: [] },
    );
    return store;
  }

  it('saves nothing until something changes, then saves the change', async () => {
    const user = userEvent.setup();
    const store = await storeWith(typedLeg);
    renderApp(store, '/log/m-1/edit');

    expect(await screen.findByRole('heading', { name: 'Edit entry' })).toBeInTheDocument();
    expect(within(section('Flight')).getByLabelText('Tail')).toHaveValue('N700SK');
    expect(within(section('Times')).getByLabelText('Out')).toHaveValue('0030');
    expect(screen.getByRole('button', { name: 'No changes' })).toBeDisabled();

    const remarks = screen.getByRole('textbox', { name: 'Remarks' });
    await user.clear(remarks);
    await user.type(remarks, 'Gusty at LAX');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();

    const saved = (await readMainBook(store))?.entries[0];
    expect(saved).toMatchObject({ id: 'm-1', remarks: 'Gusty at LAX', flightNumber: 'SKW5123' });
    expect(saved?.durations).toEqual(typedLeg.durations);
    expect(store.settings.get('entry.editDraft')).toBeNull();
  });

  it('keeps a change to an imported entry as a correction of that field only', async () => {
    const user = userEvent.setup();
    const imported = {
      ...typedLeg,
      id: 'imp-1',
      flightNumber: 'DL5123',
      totalSource: 'typed' as const,
      durations: { ...typedLeg.durations, night: 30 },
      source: { kind: 'import' as const, batchId: 'logten' },
    };
    delete (imported as Partial<typeof imported>).marketingCarrier;
    const store = await storeWith(imported);
    renderApp(store, '/log/imp-1/edit');

    expect(await screen.findByText(/kept as a correction/)).toBeInTheDocument();
    const remarks = screen.getByRole('textbox', { name: 'Remarks' });
    await user.clear(remarks);
    await user.type(remarks, 'Gusty at LAX');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/kept apart from the imported entry/)).toBeInTheDocument();

    const edits = await store.loadEntryEdits();
    expect(Object.keys(edits)).toEqual(['imp-1']);
    expect(edits['imp-1']?.changes).toEqual({ remarks: 'Gusty at LAX' });
  });

  it('offers the block time for a typed total that disagrees with it', async () => {
    const user = userEvent.setup();
    const wrong = {
      ...typedLeg,
      totalSource: 'typed' as const,
      durations: { ...typedLeg.durations, total: 1308, pic: 1308 },
    };
    const store = await storeWith(wrong);
    renderApp(store, '/log/m-1/edit');

    expect(await screen.findByText(/The total, 21:48, was typed/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use the block time' }));
    expect(screen.getByText('The total changes from 21:48 to 1:45.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();
    expect((await readMainBook(store))?.entries[0]?.durations).toMatchObject({
      total: 105,
      pic: 105,
    });
  });

  it('is opened from the entry in My logbook, and comes back there on Cancel', async () => {
    const user = userEvent.setup();
    const store = await storeWith(typedLeg);
    await store.setSetting('app.selectedBook', 'main');
    renderApp(store, '/entry/m-1');
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('heading', { name: 'Edit entry' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('complementary', { name: 'Entry detail' })).toBeInTheDocument();
  });

  it('deletes an entry after asking, and brings it back', async () => {
    const user = userEvent.setup();
    const store = await storeWith(typedLeg);
    await store.setSetting('app.selectedBook', 'main');
    renderApp(store, '/entry/m-1');
    await user.click(await screen.findByRole('button', { name: 'Delete…' }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect((await readMainBook(store))?.entries[0]?.deletedAt).toBeUndefined();

    await user.click(screen.getByRole('button', { name: 'Delete…' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Deleted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect((await readMainBook(store))?.entries[0]?.deletedAt).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Bring it back' }));
    await waitFor(() => expect(screen.queryByText('Deleted')).not.toBeInTheDocument());
    expect((await readMainBook(store))?.entries[0]?.deletedAt).toBeUndefined();
  });

  it('offers no Edit for an entry no form can edit yet, and says why', async () => {
    const store = await storeWith(makeEntry({ id: 'ga-1', rule: '91', airframeId: 'af:N700SK' }));
    await store.setSetting('app.selectedBook', 'main');
    renderApp(store, '/entry/ga-1');
    expect(await screen.findByText(/Only airline legs can be edited so far/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeInTheDocument();
  });

  it('says when an entry cannot be edited with this form yet', async () => {
    const store = await storeWith(makeEntry({ id: 'ga-1', rule: '91', airframeId: 'af:N700SK' }));
    renderApp(store, '/log/ga-1/edit');
    expect(await screen.findByText(/Only airline legs can be edited so far/)).toBeInTheDocument();
  });
});

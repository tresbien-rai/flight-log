import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAircraftEdits } from '@core/aircraft';
import { airlineDirectory, type EmploymentPeriod } from '@core/airlines';
import { newDraft } from '@core/entries';
import { makeAirframe, makeEntry, makeLogbook, makeType } from '@core/validation/testing';
import { readMainBook } from '@storage/index';
import { formFromDraft } from '../lib/entryForm';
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
  await user.click(within(section('Flying')).getByRole('radio', { name: 'Pilot flying' }));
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
    await user.click(screen.getByRole('button', { name: /Warning .*PIC/ }));
    const worth = screen.getByRole('list', { name: 'Worth a look' });
    expect(within(worth).getByText(/plus SIC \(1:45\)/)).toBeInTheDocument();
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
    // Nothing is wrong yet, only not filled in: no list of mistakes.
    expect(screen.queryByRole('list', { name: 'Before saving' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Still needed: aircraft, departure airport, arrival airport, Out and In times, PF or PM',
      ),
    ).toBeInTheDocument();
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
      expect(store.settings.get('entry.draft')).toMatchObject({ state: { flightNumber: '5123' } }),
    );
    first.unmount();
    renderApp(store, '/log/new');
    expect(await screen.findByText(/Your unsaved entry is back/)).toBeInTheDocument();
    expect(screen.getByLabelText('Flight number')).toHaveValue('5123');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByLabelText('Flight number')).toHaveValue('');
  });

  it('gives back what was typed when another kind of entry is tapped by mistake', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    const first = renderApp(store, '/log/new');
    await typeLeg(user);
    await user.click(screen.getByRole('radio', { name: 'GA' }));
    expect(within(section('Flight')).getByLabelText('From')).toHaveValue('');
    expect(screen.getByText(/typed under Airline leg is kept/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Airline leg' }));
    expect(within(section('Flight')).getByLabelText('From')).toHaveValue('slc');
    expect(within(section('Times')).getByLabelText('In')).toHaveValue('0215');

    // Closing the app on the blank GA form brings back the leg, not the blank form.
    await user.click(screen.getByRole('radio', { name: 'GA' }));
    first.unmount();
    renderApp(store, '/log/new');
    expect(await screen.findByText(/Your unsaved entry is back/)).toBeInTheDocument();
    expect(screen.getByLabelText('Flight number')).toHaveValue('5123');
  });

  it('keeps nothing of a form nobody typed in, nor one an older version kept', async () => {
    const store = await storeWithFleet();
    const first = renderApp(store, '/log/new');
    await screen.findByRole('heading', { name: 'New airline leg' });
    first.unmount();
    await waitFor(() => expect(store.settings.get('entry.draft')).toBeNull());

    const old = {
      ...formFromDraft(
        newDraft('airline', '2026-01-02', JOB as EmploymentPeriod),
        { employment: [JOB as EmploymentPeriod], airlines: airlineDirectory() },
        { clockMode: 'utc' },
      ),
      pilotFlying: false,
    };
    await store.setSetting('entry.draft', old);
    renderApp(store, '/log/new');
    expect(await screen.findByLabelText(/Date/)).not.toHaveValue('2026-01-02');
    expect(screen.queryByText(/unsaved entry is back/)).not.toBeInTheDocument();
  });

  it('keeps the last thing typed when the form is left at once', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    const view = renderApp(store, '/log/new');
    await user.type(await screen.findByLabelText('Flight number'), '77');
    view.unmount();
    expect(store.settings.get('entry.draft')).toMatchObject({ state: { flightNumber: '77' } });
  });

  describe('Next leg', () => {
    async function storeWithLeg() {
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
      return store;
    }

    it('comes back after the page is reloaded', async () => {
      const user = userEvent.setup();
      const store = await storeWithLeg();
      const first = renderApp(store, '/log/new?after=m1&as=next');
      await user.type(await screen.findByLabelText('To'), 'KSLC');
      first.unmount();
      renderApp(store, '/log/new?after=m1&as=next');
      expect(await screen.findByLabelText('To')).toHaveValue('KSLC');
      await user.click(screen.getByRole('button', { name: 'Start over' }));
      expect(screen.getByLabelText('To')).toHaveValue('');
      expect(screen.getByLabelText('From')).toHaveValue('KLAX');
    });

    it('asks before it takes the place of an unfinished entry', async () => {
      const user = userEvent.setup();
      const store = await storeWithLeg();
      const first = renderApp(store, '/log/new');
      await user.type(await screen.findByLabelText('Flight number'), '5999');
      first.unmount();

      const second = renderApp(store, '/log/new?after=m1&as=next');
      expect(
        await screen.findByRole('heading', { name: 'You have an unfinished entry' }),
      ).toBeInTheDocument();
      expect(screen.getByText(/Airline leg · .* · 5999/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Finish it' }));
      expect(await screen.findByLabelText('Flight number')).toHaveValue('5999');
      second.unmount();

      renderApp(store, '/log/new?after=m1&as=next');
      await user.click(await screen.findByRole('button', { name: /Discard it and start/ }));
      expect(await screen.findByLabelText('From')).toHaveValue('KLAX');
      await waitFor(() => expect(store.settings.get('entry.draft')).toBeNull());
    });
  });

  it('does not save a leg without its arrival airport, or without PF or PM', async () => {
    const user = userEvent.setup();
    renderApp(await storeWithFleet(), '/log/new');
    await typeLeg(user);
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeEnabled();
    const to = within(section('Flight')).getByLabelText('To');
    await user.clear(to);
    expect(save).toBeDisabled();
    expect(screen.getByText('Still needed: arrival airport')).toBeInTheDocument();
    await user.type(to, 'lax');
    await user.click(screen.getByRole('radio', { name: 'Pilot monitoring' }));
    expect(save).toBeEnabled();
    expect(screen.getByText(/No takeoffs or landings \(pilot monitoring\)/)).toBeInTheDocument();
  });

  it('names a time typed out of order, once it is typed, and does not save it', async () => {
    const user = userEvent.setup();
    renderApp(await storeWithFleet(), '/log/new');
    await typeLeg(user);
    const off = within(section('Times')).getByLabelText('Off');
    await user.clear(off);
    await user.type(off, '002');
    expect(screen.queryByText(/earlier than|four digits/)).not.toBeInTheDocument();
    await user.type(off, '1');
    expect(within(section('Times')).getByText(/Off is earlier than Out/)).toBeInTheDocument();
    expect(screen.queryByText(/Block/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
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

  it('keeps unsaved changes to each entry, and nothing of one only looked at', async () => {
    const user = userEvent.setup();
    const other = {
      ...typedLeg,
      id: 'm-2',
      date: '2026-07-02',
      out: '2026-07-03T00:30Z',
      off: '2026-07-03T00:42Z',
      on: '2026-07-03T02:08Z',
      in: '2026-07-03T02:15Z',
    };
    const store = await storeWith(typedLeg, other);
    const remarks = () => screen.findByRole('textbox', { name: 'Remarks' });
    const first = renderApp(store, '/log/m-1/edit');
    await user.type(await remarks(), ' one');
    first.unmount();
    const second = renderApp(store, '/log/m-2/edit');
    await remarks();
    second.unmount();
    expect(Object.keys(store.settings.get('entry.editDraft') as object)).toEqual(['m-1']);
    const third = renderApp(store, '/log/m-2/edit');
    await user.type(await remarks(), ' two');
    third.unmount();

    const fourth = renderApp(store, '/log/m-1/edit');
    expect(await remarks()).toHaveValue('Smooth one');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    fourth.unmount();
    expect(Object.keys(store.settings.get('entry.editDraft') as object)).toEqual(['m-2']);
  });

  it('gives back changes made before trying another kind of flight', async () => {
    const user = userEvent.setup();
    renderApp(await storeWith(typedLeg), '/log/m-1/edit');
    await user.type(await screen.findByRole('textbox', { name: 'Remarks' }), ' one');
    await user.click(screen.getByRole('radio', { name: 'GA' }));
    expect(screen.getByRole('textbox', { name: 'Remarks' })).toHaveValue('Smooth');
    await user.click(screen.getByRole('radio', { name: 'Airline leg' }));
    expect(screen.getByRole('textbox', { name: 'Remarks' })).toHaveValue('Smooth one');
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
});

describe('the simulator form', () => {
  const SESSION = makeEntry({
    id: 'ff:7',
    kind: 'simulator',
    date: '2024-03-11',
    rule: '91',
    airframeId: undefined,
    deviceId: 'dev:FFS-EX-100',
    totalSource: 'typed',
    durations: { ...makeEntry().durations, total: 0, pic: 0, simulator: 240 },
    dayTakeoffs: 3,
    landings: { dayFullStop: 6, nightFullStop: 0, dayTouchAndGo: 0, nightTouchAndGo: 0 },
    remarks: 'Recurrent',
    source: { kind: 'import', batchId: 'foreflight' },
  });

  async function storeWithSim() {
    const store = await storeWithFleet();
    const book = await readMainBook(store);
    await store.replaceBook(
      'main',
      {
        ...book!,
        devices: [
          { id: 'dev:FFS-EX-100', name: 'FFS-EX-100', level: 'FFS', represents: 'CRJ-700' },
        ],
        entries: [SESSION],
      },
      { updatedAt: '2026-01-01T00:00:00Z', issues: [], notes: [] },
    );
    return store;
  }

  it('switches a new entry to a simulator session and saves it', async () => {
    const user = userEvent.setup();
    const store = await storeWithSim();
    renderApp(store, '/log/new');
    expect(await screen.findByRole('heading', { name: 'New airline leg' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Simulator' }));
    expect(screen.getByRole('heading', { name: 'New simulator session' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Flight' })).not.toBeInTheDocument();

    const session = section('Session');
    const date = within(session).getByLabelText('Date');
    await user.clear(date);
    await user.type(date, '2026-07-02');
    await user.type(within(session).getByLabelText('Device'), 'ffs-ex-100');
    expect(within(session).getByText('FFS · represents CRJ-700')).toBeInTheDocument();
    await user.type(within(session).getByLabelText('Session length'), '4');
    await user.type(within(section('Time logged')).getByLabelText('Simulated instrument'), '1:30');
    await user.click(within(section('People')).getByRole('button', { name: '+ Instructor' }));
    await user.type(screen.getByLabelText('Crew member 1 name'), 'Pat Example');
    expect(screen.getByText('4:00 session')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();
    expect(screen.getByText(/FFS-EX-100 · 4:00/)).toBeInTheDocument();
    const saved = (await readMainBook(store))?.entries.find((e) => e.id !== SESSION.id);
    expect(saved).toMatchObject({
      kind: 'simulator',
      date: '2026-07-02',
      deviceId: 'dev:FFS-EX-100',
      durations: { total: 0, simulator: 240, simulatedInstrument: 90 },
      crew: [{ personId: 'p:example pat', role: 'instructor' }],
      source: { kind: 'manual' },
    });

    await user.click(screen.getByRole('button', { name: 'Another session' }));
    expect(await screen.findByRole('heading', { name: 'Next session' })).toBeInTheDocument();
    expect(within(section('Session')).getByLabelText('Device')).toHaveValue('FFS-EX-100');
  });

  it('adds a training device the book does not know', async () => {
    const user = userEvent.setup();
    const store = await storeWithSim();
    renderApp(store, '/log/new');
    await user.click(await screen.findByRole('radio', { name: 'Simulator' }));
    const session = section('Session');
    await user.type(within(session).getByLabelText('Device'), 'Redbird MX2');
    await user.type(within(session).getByLabelText('Session length'), '1.2');
    expect(within(session).getByText(/added to your simulators when you save/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('Still needed: level of Redbird MX2')).toBeInTheDocument();
    await user.selectOptions(within(session).getByLabelText('Level'), 'AATD');
    await user.selectOptions(within(session).getByLabelText('Type it represents'), 'CRJ-700');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();
    expect((await store.loadAircraftEdits()).addedDevices).toEqual({
      'dev:REDBIRD MX2': {
        id: 'dev:REDBIRD MX2',
        name: 'Redbird MX2',
        level: 'AATD',
        represents: 'CRJ-700',
      },
    });
    const book = applyAircraftEdits((await readMainBook(store))!, await store.loadAircraftEdits());
    expect(book.devices.map((d) => d.id)).toContain('dev:REDBIRD MX2');
    expect(book.entries.find((e) => e.id !== 'ff:7')?.deviceId).toBe('dev:REDBIRD MX2');
  });

  it('edits an imported session, keeping what the form does not show', async () => {
    const user = userEvent.setup();
    const store = await storeWithSim();
    await store.setSetting('app.selectedBook', 'main');
    renderApp(store, '/entry/ff%3A7');
    expect(await screen.findByRole('button', { name: 'Next session' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Return trip' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));

    expect(await screen.findByRole('heading', { name: 'Edit entry' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Kind of entry' })).not.toBeInTheDocument();
    const session = section('Session');
    expect(within(session).getByLabelText('Device')).toHaveValue('FFS-EX-100');
    expect(within(session).getByLabelText('Session length')).toHaveValue('4:00');
    expect(screen.getByRole('button', { name: 'No changes' })).toBeDisabled();

    const length = within(session).getByLabelText('Session length');
    await user.clear(length);
    await user.type(length, '4:30');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();
    const edited = (await readMainBook(store))?.entries.find((e) => e.id === SESSION.id);
    expect(edited).toMatchObject({
      durations: { simulator: 270 },
      dayTakeoffs: 3,
      landings: { dayFullStop: 6 },
      remarks: 'Recurrent',
    });
  });
});

describe('the ground form', () => {
  it('logs a ground session and edits it from the detail', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    await store.setSetting('app.selectedBook', 'main');
    renderApp(store, '/log/new');
    await user.click(await screen.findByRole('radio', { name: 'Ground' }));
    expect(screen.getByRole('heading', { name: 'New ground session' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Approaches and holds' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Time logged' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Device')).not.toBeInTheDocument();

    const session = section('Session');
    const date = within(session).getByLabelText('Date');
    await user.clear(date);
    await user.type(date, '2026-07-03');
    await user.type(within(session).getByLabelText('Session length'), '1.5');
    const people = section('People');
    expect(within(people).queryByRole('button', { name: '+ Pilot' })).not.toBeInTheDocument();
    await user.click(within(people).getByRole('button', { name: '+ Instructor' }));
    await user.type(screen.getByLabelText('Crew member 1 name'), 'Pat Example');
    await user.type(screen.getByRole('textbox', { name: 'Remarks' }), 'Systems review');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();
    expect(screen.getByText(/Ground training · 1:30/)).toBeInTheDocument();
    const saved = (await readMainBook(store))?.entries[0];
    expect(saved).toMatchObject({
      kind: 'ground',
      date: '2026-07-03',
      durations: { total: 0, groundTraining: 90 },
      crew: [{ personId: 'p:example pat', role: 'instructor' }],
      remarks: 'Systems review',
    });

    await user.click(screen.getByRole('button', { name: 'Show in my logbook' }));
    expect(await screen.findByRole('button', { name: 'Next session' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const length = within(await screen.findByRole('region', { name: 'Session' })).getByLabelText(
      'Session length',
    );
    expect(length).toHaveValue('1:30');
    expect(screen.getByRole('button', { name: 'No changes' })).toBeDisabled();
    await user.clear(length);
    await user.type(length, '2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();
    expect(screen.getByText(/Ground training · 2:00/)).toBeInTheDocument();
    expect((await readMainBook(store))?.entries[0]?.durations.groundTraining).toBe(120);
  });
});

describe('the GA form', () => {
  const EARLIER = makeEntry({
    id: 'm-1',
    date: '2024-05-01',
    rule: '91',
    from: 'KSLC',
    to: 'KSLC',
    airframeId: 'af:N12345',
    hobbsOut: 12330,
    hobbsIn: 12345,
    totalSource: 'hobbs',
    durations: { total: 90, pic: 90 },
  });

  async function storeWithCessna(entries = [EARLIER]) {
    const store = await storeWithFleet();
    const book = await readMainBook(store);
    await store.replaceBook(
      'main',
      {
        ...book!,
        aircraftTypes: [...book!.aircraftTypes, makeType({ id: 'C172' })],
        airframes: [
          ...book!.airframes,
          makeAirframe({
            id: 'af:N12345',
            registrations: [{ value: 'N12345' }],
            configurations: [{ value: 'C172' }],
          }),
        ],
        entries,
      },
      { updatedAt: '2026-01-01T00:00:00Z', issues: [], notes: [] },
    );
    await store.setSetting('app.selectedBook', 'main');
    return store;
  }

  it('logs a GA flight in the aircraft last flown, from the hobbs it ended on', async () => {
    const user = userEvent.setup();
    const store = await storeWithCessna();
    await store.saveProfileDoc('profileSettings', { ga: { hobbs: true } });
    renderApp(store, '/log/new');
    await user.click(await screen.findByRole('radio', { name: 'GA' }));
    expect(screen.getByRole('heading', { name: 'New GA flight' })).toBeInTheDocument();

    const flight = section('Flight');
    expect(within(flight).queryByLabelText('Flight number')).not.toBeInTheDocument();
    expect(within(flight).getByLabelText('Tail')).toHaveValue('N12345');
    const date = within(flight).getByLabelText(/Date/);
    await user.clear(date);
    await user.type(date, '2024-05-02');
    await user.type(within(flight).getByLabelText('From'), 'slc');
    await user.type(within(flight).getByLabelText('To'), 'lax');

    const times = section('Times');
    expect(within(times).queryByLabelText('Out')).not.toBeInTheDocument();
    expect(within(times).getByLabelText('Hobbs out')).toHaveAttribute('placeholder', '1234.5');
    await user.type(within(times).getByLabelText('Hobbs in'), '1236.0');
    expect(
      within(times).getByText('Hobbs 1.5 (1:30), from 1234.5, where the last flight ended'),
    ).toBeInTheDocument();

    const flying = section('Flying');
    expect(within(flying).queryByRole('radiogroup', { name: 'Seat' })).not.toBeInTheDocument();
    expect(within(flying).queryByRole('checkbox')).not.toBeInTheDocument();
    for (const label of ['Day takeoffs', 'Day landings']) {
      const count = within(flying).getByLabelText(label);
      await user.clear(count);
      await user.type(count, '2');
    }
    expect(within(section('Time logged')).getByLabelText('Total')).toHaveAttribute(
      'placeholder',
      '1:30',
    );
    expect(screen.getByText('1:30 total')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next leg' })).toBeInTheDocument();
    const saved = (await readMainBook(store))?.entries.find((e) => e.id !== 'm-1');
    expect(saved).toMatchObject({
      rule: '91',
      airframeId: 'af:N12345',
      from: 'KSLC',
      to: 'KLAX',
      hobbsOut: 12345,
      hobbsIn: 12360,
      totalSource: 'hobbs',
      durations: { total: 90, pic: 90 },
      dayTakeoffs: 2,
      landings: { dayFullStop: 2 },
    });
    expect(saved?.operatorId).toBeUndefined();
  });

  it('edits a GA flight’s typed total, and moves it to the airline form', async () => {
    const user = userEvent.setup();
    const imported = makeEntry({
      id: 'lt:4',
      date: '2024-05-03',
      rule: '91',
      from: 'KSLC',
      to: 'KLAX',
      airframeId: 'af:N12345',
      durations: { total: 84, pic: 84 },
      source: { kind: 'import', batchId: 'logten' },
    });
    const store = await storeWithCessna([imported]);
    renderApp(store, '/log/lt:4/edit');
    const total = within(await screen.findByRole('region', { name: 'Time logged' })).getByLabelText(
      'Total',
    );
    expect(total).toHaveValue('1:24');
    expect(screen.getByRole('radio', { name: 'GA' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'No changes' })).toBeDisabled();
    await user.clear(total);
    await user.type(total, '1.5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();
    expect((await readMainBook(store))?.entries[0]).toMatchObject({
      rule: '91',
      durations: { total: 90, pic: 90 },
    });

    await user.click(screen.getByRole('button', { name: 'Back to the entry' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.click(await screen.findByRole('radio', { name: 'Airline leg' }));
    expect(within(section('Flight')).getByLabelText('Flight number')).toBeInTheDocument();
    expect(within(section('Time logged')).queryByLabelText('Total')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'GA' }));
    expect(screen.getByRole('button', { name: 'No changes' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Airline leg' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();
    expect((await readMainBook(store))?.entries[0]).toMatchObject({
      rule: '121',
      durations: { total: 90 },
    });
  });

  it('logs an instruction flight with its student and levels, and starts the next one alike', async () => {
    const user = userEvent.setup();
    const store = await storeWithCessna();
    renderApp(store, '/log/new');
    await user.click(await screen.findByRole('radio', { name: 'Instruction' }));
    expect(screen.getByRole('heading', { name: 'New instruction flight' })).toBeInTheDocument();
    const flight = section('Flight');
    expect(within(flight).getByLabelText('Tail')).toHaveValue('N12345');
    const date = within(flight).getByLabelText(/Date/);
    await user.clear(date);
    await user.type(date, '2024-05-02');
    await user.type(within(flight).getByLabelText('From'), 'slc');

    const levels = section('Instruction given');
    await user.click(within(levels).getByRole('checkbox', { name: 'Private' }));
    await user.click(within(levels).getByRole('checkbox', { name: 'Commercial' }));
    const people = section('Crew');
    expect(within(people).queryByRole('button', { name: '+ Instructor' })).not.toBeInTheDocument();
    await user.click(within(people).getByRole('button', { name: '+ Student' }));
    await user.type(screen.getByLabelText('Crew member 1 name'), 'Sam Sample');
    const logged = section('Time logged');
    await user.type(within(logged).getByLabelText('Total'), '1.2');
    expect(within(logged).getByLabelText('Dual given')).toHaveAttribute('placeholder', '1:12');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();
    const saved = (await readMainBook(store))?.entries.find((e) => e.id !== 'm-1');
    expect(saved).toMatchObject({
      rule: '91',
      from: 'KSLC',
      durations: { total: 72, pic: 72, dualGiven: 72 },
      instructionLevels: ['private', 'commercial'],
      crew: [{ personId: 'p:sam sample', role: 'student' }],
    });

    await user.click(screen.getByRole('button', { name: 'Next leg' }));
    expect(await screen.findByRole('heading', { name: 'Next leg' })).toBeInTheDocument();
    expect(
      within(section('Instruction given')).getByRole('checkbox', { name: 'Commercial' }),
    ).toBeChecked();
    expect(screen.getByLabelText('Crew member 1 name')).toHaveValue('Sam Sample');
  });

  it('asks for dual given on an instruction flight', async () => {
    const user = userEvent.setup();
    const store = await storeWithCessna();
    renderApp(store, '/log/new');
    await user.click(await screen.findByRole('radio', { name: 'Instruction' }));
    const flight = section('Flight');
    await user.type(within(flight).getByLabelText('From'), 'slc');
    const logged = section('Time logged');
    await user.type(within(logged).getByLabelText('Total'), '1.0');
    await user.type(within(logged).getByLabelText('Dual given'), '0');
    expect(
      within(section('Time logged')).getByText(/An instruction flight has dual given/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('takes an edited GA flight to instruction and back', async () => {
    const user = userEvent.setup();
    const store = await storeWithCessna();
    renderApp(store, '/log/m-1/edit');
    await user.click(await screen.findByRole('radio', { name: 'Instruction' }));
    await user.click(
      within(section('Instruction given')).getByRole('checkbox', { name: 'Instrument' }),
    );
    await user.click(screen.getByRole('radio', { name: 'GA' }));
    expect(screen.queryByRole('region', { name: 'Instruction given' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'No changes' })).toBeDisabled();
    // The level ticked before is still there.
    await user.click(screen.getByRole('radio', { name: 'Instruction' }));
    expect(
      within(section('Instruction given')).getByRole('checkbox', { name: 'Instrument' }),
    ).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changes saved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to the entry' })).toBeInTheDocument();
    expect((await readMainBook(store))?.entries[0]).toMatchObject({
      rule: '91',
      durations: { total: 90, pic: 90, dualGiven: 90 },
      instructionLevels: ['instrument'],
    });
  });

  it('says when a typed flight is also in an export', async () => {
    const user = userEvent.setup();
    const store = await storeWithCessna([{ ...EARLIER, linkedImportId: 'ff:9' }]);
    renderApp(store, '/entry/m-1');
    expect(await screen.findByText(/Also in an export/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete…' }));
    expect(screen.getByText(/rebuilding My logbook then brings that one in/)).toBeInTheDocument();
  });
});

describe('passengers, the flag and event marks', () => {
  it('logs an airline leg with its passengers, flagged', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    renderApp(store, '/log/new');
    await typeLeg(user);

    await user.type(within(section('Crew')).getByLabelText('Passenger count'), '65');
    // Event marks are switched off on the airline form by default.
    const flag = section('Flag');
    expect(within(flag).queryByRole('checkbox', { name: 'Checkride' })).not.toBeInTheDocument();
    await user.click(within(flag).getByRole('checkbox', { name: 'Flagged' }));

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved to My logbook')).toBeInTheDocument();
    const saved = (await readMainBook(store))?.entries[0];
    expect(saved).toMatchObject({ passengerCount: 65, flagged: true });
    expect(saved?.marks).toBeUndefined();
  });

  it('marks a simulator session as a checkride, without passengers', async () => {
    const user = userEvent.setup();
    const store = await storeWithFleet();
    renderApp(store, '/log/new');
    await user.click(await screen.findByRole('radio', { name: 'Simulator' }));
    expect(screen.queryByLabelText('Passenger count')).not.toBeInTheDocument();
    const marks = section('Flag and events');
    await user.click(within(marks).getByRole('checkbox', { name: 'Checkride' }));
    expect(within(marks).getByRole('checkbox', { name: 'Checkride' })).toBeChecked();
    expect(within(marks).getByRole('checkbox', { name: 'Flagged' })).not.toBeChecked();
  });
});

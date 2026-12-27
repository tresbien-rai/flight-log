import { describe, expect, it } from 'vitest';
import { airlineDirectory, type EmploymentPeriod } from '@core/airlines';
import type { Airport, AirportLookup } from '@core/airports';
import { newDraft, nextLeg, returnTrip } from '@core/entries';
import { makeAirframe, makeEntry, makeLogbook, makeType } from '@core/validation/testing';
import {
  airframeForTail,
  completeForm,
  evaluateForm,
  formFromDraft,
  formFromEntry,
  hasForm,
  startingProfile,
  switchableProfiles,
  withBlockTotal,
  runwayOf,
  type FormContext,
  type FormState,
} from './entryForm';

const AIRPORTS: Airport[] = [
  { ident: 'KSLC', iata: 'SLC', lat: 40.79, lon: -111.98, tz: 'America/Denver' },
  { ident: 'KLAX', iata: 'LAX', lat: 33.94, lon: -118.41, tz: 'America/Los_Angeles' },
];
const airports: AirportLookup = (id) =>
  AIRPORTS.find((a) => a.ident === id.toUpperCase() || a.iata === id.toUpperCase());

const JOB: EmploymentPeriod = {
  id: 'j',
  airline: 'SKW',
  from: '2021-07-15',
  seat: 'PIC',
  rule: '121',
};

const logbook = makeLogbook({
  aircraftTypes: [makeType({ id: 'CRJ-700' })],
  airframes: [
    makeAirframe({
      id: 'af:N700SK',
      registrations: [{ value: 'N700SK' }],
      configurations: [{ value: 'CRJ-700' }],
    }),
  ],
  people: [{ id: 'p:example pat', name: 'Pat Example', givenName: 'Pat', familyName: 'Example' }],
  entries: [],
});

const ctx: FormContext = { airports, logbook, employment: [JOB], airlines: airlineDirectory() };
const ids = { now: '2026-12-03T20:00Z', newId: 'new-1' };

function form(overrides: Partial<FormState> = {}): FormState {
  return {
    ...formFromDraft(newDraft('airline', '2026-06-30', JOB), ctx, { clockMode: 'utc' }),
    flightNumber: '5123',
    partner: 'DL',
    tail: 'n700sk',
    from: 'slc',
    to: 'lax',
    times: { out: '0030', off: '0042', on: '0208', in: '0215' },
    pilotFlying: true,
    ...overrides,
  };
}

describe('formFromDraft', () => {
  it('starts a new airline leg with the job’s seat and rule', () => {
    const state = formFromDraft(newDraft('airline', '2026-06-30', JOB), ctx, {
      clockMode: 'local',
    });
    expect(state).toMatchObject({
      profile: 'airline',
      date: '2026-06-30',
      seat: 'PIC',
      clockMode: 'local',
      base: { rule: '121', operatorId: 'SKW', source: { kind: 'manual' } },
      crew: [],
    });
  });

  it('carries the tail, airports, partner and crew from the last leg', () => {
    const last = makeEntry({
      id: 'e1',
      date: '2026-06-30',
      rule: '121',
      from: 'KSLC',
      to: 'KLAX',
      airframeId: 'af:N700SK',
      marketingCarrier: 'DL',
      seat: 'PIC',
      crew: [{ personId: 'p:example pat', role: 'SIC' }],
    });
    expect(formFromDraft(nextLeg(last), ctx, { clockMode: 'utc' })).toMatchObject({
      tail: 'N700SK',
      from: 'KLAX',
      to: '',
      partner: 'DL',
      crew: [{ name: 'Pat Example', role: 'SIC' }],
    });
    expect(formFromDraft(returnTrip(last), ctx, { clockMode: 'utc' })).toMatchObject({
      from: 'KLAX',
      to: 'KSLC',
    });
  });
});

describe('evaluateForm', () => {
  it('makes a finished airline leg from what is typed', () => {
    const result = evaluateForm(form(), ctx, ids);
    expect(result.problems).toEqual([]);
    if (!result.finished.ok) throw new Error('not finished');
    expect(result.finished.entry).toMatchObject({
      id: 'new-1',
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
      durations: { total: 105, pic: 105, crossCountry: 105 },
      dayTakeoffs: 1,
      landings: { dayFullStop: 1 },
      source: { kind: 'manual' },
    });
    expect(result.newAirframe).toBeUndefined();
    expect(result.typeChange).toBeUndefined();
    expect(result.currentType).toBe('CRJ-700');
  });

  it('adds a tail the book does not know, once its type is chosen', () => {
    const missing = evaluateForm(form({ tail: 'N550SK' }), ctx, ids);
    expect(missing.problems.map((p) => p.field)).toContain('typeId');
    const chosen = evaluateForm(form({ tail: 'N550SK', typeId: 'CRJ-550' }), ctx, ids);
    expect(chosen.problems).toEqual([]);
    expect(chosen.newAirframe).toMatchObject({
      id: 'af:N550SK',
      configurations: [{ value: 'CRJ-550' }],
    });
  });

  it('offers the conversion when a known tail is logged in a new type', () => {
    const result = evaluateForm(form({ typeId: 'CRJ-550' }), ctx, ids);
    expect(result.typeChange).toMatchObject({
      airframeId: 'af:N700SK',
      before: 'CRJ-700',
      after: 'CRJ-550',
    });
  });

  it('keeps typed instrument and night time, and typed landings', () => {
    const result = evaluateForm(
      form({
        durations: { actualInstrument: '0.4', night: '0:10' },
        landings: {
          dayTakeoffs: 0,
          nightTakeoffs: 0,
          dayFullStop: 0,
          nightFullStop: 0,
          dayTouchAndGo: 2,
          nightTouchAndGo: 0,
        },
      }),
      ctx,
      ids,
    );
    if (!result.finished.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.finished.entry.durations).toMatchObject({ actualInstrument: 24, night: 10 });
    expect(result.finished.entry.landings.dayTouchAndGo).toBe(2);
    expect(result.finished.entry.dayTakeoffs).toBe(0);
  });

  it('records approaches at the arrival airport, and go-arounds with reasons', () => {
    const result = evaluateForm(
      form({
        approaches: [
          { type: 'ILS', runway: '24r', airport: '' },
          { type: 'RNAV-GPS', runway: '6', airport: 'KSLC' },
        ],
        events: [
          { kind: 'go-around', reason: '  Unstable at 500 ft ' },
          { kind: 'missed-approach' },
        ],
      }),
      ctx,
      ids,
    );
    if (!result.finished.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.finished.entry.approaches).toEqual([
      { type: 'ILS', runway: '24R', airport: 'KLAX' },
      { type: 'RNAV-GPS', runway: '06', airport: 'KSLC' },
    ]);
    expect(result.finished.entry.events).toEqual([
      { kind: 'go-around', reason: 'Unstable at 500 ft' },
      { kind: 'missed-approach' },
    ]);
    expect(result.finished.entry.goArounds).toBe(2);
  });

  it('names new crew members and reuses known ones', () => {
    const result = evaluateForm(
      form({
        crew: [
          { name: 'Example, Pat', role: 'SIC' },
          { name: 'Sam Sample', role: 'observer' },
          { name: '  ', role: 'SIC' },
        ],
      }),
      ctx,
      ids,
    );
    if (!result.finished.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.finished.entry.crew).toEqual([
      { personId: 'p:example pat', role: 'SIC' },
      { personId: 'p:sam sample', role: 'observer' },
    ]);
    expect(result.newPeople).toEqual([
      { id: 'p:sam sample', name: 'Sam Sample', givenName: 'Sam', familyName: 'Sample' },
    ]);
  });

  it('says what is wrong with what was typed', () => {
    const result = evaluateForm(
      form({
        flightNumber: 'ferry',
        times: { out: '2500' },
        durations: { night: 'lots' },
        approaches: [{ type: 'ILS', runway: '40', airport: '' }],
        holds: '1.5',
      }),
      ctx,
      ids,
    );
    expect(result.problems.map((p) => p.field)).toEqual(
      expect.arrayContaining(['flightNumber', 'out', 'night', 'approach-0', 'holds']),
    );
  });

  it('asks for the employer when only digits are typed and there is no job', () => {
    const result = evaluateForm(form(), { ...ctx, employment: [] }, ids);
    expect(result.problems[0]?.message).toMatch(/Settings → Employment/);
    expect(
      evaluateForm(form({ flightNumber: 'SKW5123' }), { ...ctx, employment: [] }, ids).problems,
    ).toEqual(expect.not.arrayContaining([expect.objectContaining({ field: 'flightNumber' })]));
  });
});

describe('evaluateForm with the validation rules', () => {
  const ruleIds = (r: ReturnType<typeof evaluateForm>) => r.findings.map((f) => f.ruleId);

  it('keeps Save off for an error the rules find against the rest of the book', () => {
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
    const withEarlier: FormContext = { ...ctx, logbook: { ...logbook, entries: [earlier] } };
    const result = evaluateForm(form(), withEarlier, ids);
    expect(result.finished.ok).toBe(true);
    expect(result.problems.map((p) => p.field)).toEqual(['rule:overlapping-times']);
    expect(result.problems[0]?.message).toMatch(/overlap/);
    expect(result.findings.every((f) => f.severity !== 'error')).toBe(true);
  });

  it('lists warnings and notes without keeping Save off', () => {
    const result = evaluateForm(form({ durations: { sic: '1:45' } }), ctx, ids);
    expect(result.problems).toEqual([]);
    expect(result.findings).toContainEqual(
      expect.objectContaining({ ruleId: 'pic-sic-overlap', severity: 'warning' }),
    );
  });

  it('checks a new tail and a type change as they will be saved', () => {
    const added = evaluateForm(form({ tail: 'N550SK', typeId: 'CRJ-550' }), ctx, ids);
    expect(added.problems).toEqual([]);
    expect(ruleIds(added)).not.toContain('missing-aircraft');
    const converted = evaluateForm(form({ typeId: 'CRJ-550' }), ctx, ids);
    expect(converted.problems).toEqual([]);
    expect(ruleIds(converted)).not.toContain('aircraft-not-in-service');
  });

  it('does not run the rules while the draft itself has problems', () => {
    const result = evaluateForm(form({ holds: '1.5', durations: { sic: '1:45' } }), ctx, ids);
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.problems.some((p) => p.field.startsWith('rule:'))).toBe(false);
    expect(result.findings).toEqual([]);
  });
});

describe('helpers', () => {
  it('normalise runways', () => {
    expect(runwayOf('6')).toBe('06');
    expect(runwayOf('24r')).toBe('24R');
    expect(runwayOf('')).toBeUndefined();
    expect(runwayOf('37')).toBeNull();
    expect(runwayOf('0')).toBeNull();
  });

  it('find a tail by any registration it wore', () => {
    expect(airframeForTail(logbook, 'n700sk', '2026-06-30')?.id).toBe('af:N700SK');
    expect(airframeForTail(logbook, 'N999', '2026-06-30')).toBeUndefined();
  });
});

describe('editing an entry', () => {
  const editIds = { now: '2026-12-06T21:00Z', newId: 'unused' };
  const finishedOf = (state: FormState, c: FormContext = ctx) => {
    const result = evaluateForm(state, c, editIds);
    if (!result.finished.ok) {
      throw new Error(`not finished: ${result.problems.map((p) => p.message).join('; ')}`);
    }
    return { result, entry: result.finished.entry };
  };

  /** A leg as the form saves it. */
  function typedLeg() {
    const result = evaluateForm(
      form({ crew: [{ name: 'Pat Example', role: 'SIC' }], remarks: 'Smooth' }),
      ctx,
      ids,
    );
    if (!result.finished.ok) throw new Error('not finished');
    return result.finished.entry;
  }

  /** An imported leg with everything the form would read differently. */
  const imported = makeEntry({
    id: 'imp-1',
    date: '2026-06-30',
    rule: '121',
    operatorId: 'SKW',
    flightNumber: 'DL5123',
    from: 'KSLC',
    to: 'KLAX',
    airframeId: 'af:N700SK',
    out: '2026-07-01T00:30Z',
    off: '2026-07-01T00:42Z',
    on: '2026-07-01T02:08Z',
    in: '2026-07-01T02:15Z',
    totalSource: 'typed',
    seat: 'PIC',
    durations: { total: 105, pic: 105, crossCountry: 105, night: 30, dualReceived: 20 },
    dayTakeoffs: 2,
    landings: { dayFullStop: 1, dayTouchAndGo: 1 },
    approaches: [{ type: 'ILS', runway: '24R', note: 'ILS OR LOC RWY 24R' }],
    holds: 1,
    goArounds: 1,
    crew: [{ personId: 'p:example pat', role: 'SIC' }],
    custom: { flag: true },
    remarks: 'DL 5123 ',
    source: { kind: 'import', batchId: 'logten' },
    acknowledged: ['date-vs-out'],
    createdAt: '2026-11-17T00:00Z',
    updatedAt: '2026-11-17T00:00Z',
  });

  it('gives back a typed leg unchanged when nothing is touched', () => {
    const leg = typedLeg();
    const { result, entry } = finishedOf(formFromEntry(leg, ctx, { clockMode: 'utc' }));
    expect(result.unchanged).toBe(true);
    expect(entry).toEqual({ ...leg, updatedAt: editIds.now });
  });

  it('gives back an imported leg unchanged, in either clock mode', () => {
    for (const clockMode of ['utc', 'local'] as const) {
      const state = formFromEntry(imported, ctx, { clockMode });
      const { result, entry } = finishedOf(state);
      expect(result.unchanged).toBe(true);
      expect(entry).toEqual({ ...imported, updatedAt: editIds.now });
    }
  });

  it('types in only what differs from what the form works out', () => {
    const state = formFromEntry(imported, ctx, { clockMode: 'utc' });
    expect(state.durations).toEqual({ night: '0:30' });
    // The imported total is typed; 50 NM cross-country is stored as 0 where the form would work
    // out 1:45: both are kept as stored.
    expect(state.base.durations).toEqual({ total: 105, dualReceived: 20, crossCountry50: 0 });
    expect(state.landings).toMatchObject({ dayTakeoffs: 2, dayFullStop: 1, dayTouchAndGo: 1 });
    expect(state.flightNumber).toBe('DL5123');
    expect(state.times).toEqual({ out: '0030', off: '0042', on: '0208', in: '0215' });
  });

  it('changes only what was changed', () => {
    const state = formFromEntry(imported, ctx, { clockMode: 'utc' });
    const { result, entry } = finishedOf({ ...state, remarks: 'Gusty at LAX' });
    expect(result.unchanged).toBe(false);
    expect(entry).toEqual({ ...imported, remarks: 'Gusty at LAX', updatedAt: editIds.now });
  });

  it('works out the total again when the times change, and says so', () => {
    const state = formFromEntry(imported, ctx, { clockMode: 'utc' });
    const { result, entry } = finishedOf({ ...state, times: { ...state.times, in: '0225' } });
    expect(entry.durations).toMatchObject({ total: 115, pic: 115, night: 30, dualReceived: 20 });
    expect(entry.in).toBe('2026-07-01T02:25Z');
    expect(entry.totalSource).toBe('block');
    expect(result.notes.map((n) => n.message)).toContain('The total changes from 1:45 to 1:55.');
  });

  it('reads the flight number again once it is changed', () => {
    const state = formFromEntry(imported, ctx, { clockMode: 'utc' });
    const { entry } = finishedOf({ ...state, flightNumber: '5124', partner: 'DL' });
    expect(entry).toMatchObject({ flightNumber: 'SKW5124', marketingCarrier: 'DL' });
  });

  it('keeps a typed total that disagrees with the block times until told to use them', () => {
    const wrong = { ...imported, durations: { ...imported.durations, total: 1308, pic: 1308 } };
    const state = formFromEntry(wrong, ctx, { clockMode: 'utc' });
    const kept = finishedOf(state);
    expect(kept.result.unchanged).toBe(true);
    expect(kept.entry.durations).toMatchObject({ total: 1308, pic: 1308 });

    const fixed = withBlockTotal(state);
    if (!fixed) throw new Error('no typed total to replace');
    const { result, entry } = finishedOf(fixed);
    expect(entry.durations).toMatchObject({ total: 105, pic: 105, night: 30, dualReceived: 20 });
    expect(entry.totalSource).toBe('block');
    expect(result.unchanged).toBe(false);
    expect(result.notes.map((n) => n.message)).toContain('The total changes from 21:48 to 1:45.');
  });

  it('works the total out from block times when the entry did', () => {
    const leg = typedLeg();
    expect(leg.totalSource).toBe('block');
    const state = formFromEntry(leg, ctx, { clockMode: 'utc' });
    expect(state.base.durations).toBeUndefined();
    expect(withBlockTotal(state)).toBeUndefined();
  });

  it('checks the edit against the rest of the book without meeting itself', () => {
    const leg = typedLeg();
    const book: FormContext = { ...ctx, logbook: { ...logbook, entries: [leg] } };
    const { result } = finishedOf(formFromEntry(leg, book, { clockMode: 'utc' }), book);
    expect(result.problems).toEqual([]);
  });
});

describe('simulator sessions', () => {
  const withDevices = makeLogbook({
    ...logbook,
    devices: [{ id: 'dev:FFS-EX-100', name: 'FFS-EX-100', level: 'FFS', represents: 'CRJ-700' }],
  });
  const simCtx: FormContext = { ...ctx, logbook: withDevices };

  function sim(overrides: Partial<FormState> = {}): FormState {
    return {
      ...formFromDraft(newDraft('simulator', '2026-06-30'), simCtx, { clockMode: 'utc' }),
      device: 'ffs-ex-100',
      durations: { simulator: '4:00', simulatedInstrument: '1.5' },
      ...overrides,
    };
  }

  it('makes a session on a known device, with no flight time and no rule from the job', () => {
    const result = evaluateForm(
      sim({
        approaches: [{ type: 'ILS', runway: '34r', airport: '' }],
        holds: '1',
        crew: [{ name: 'Pat Example', role: 'instructor' }],
        remarks: ' Recurrent ',
      }),
      simCtx,
      ids,
    );
    expect(result.problems).toEqual([]);
    expect(result.device?.id).toBe('dev:FFS-EX-100');
    expect(result.finished.ok && result.finished.entry).toMatchObject({
      kind: 'simulator',
      date: '2026-06-30',
      deviceId: 'dev:FFS-EX-100',
      rule: 'other',
      durations: { total: 0, simulator: 240, simulatedInstrument: 90, pic: 0 },
      approaches: [{ type: 'ILS', runway: '34R' }],
      holds: 1,
      crew: [{ personId: 'p:example pat', role: 'instructor' }],
      remarks: 'Recurrent',
    });
    const entry = result.finished.ok ? result.finished.entry : undefined;
    expect(entry?.airframeId).toBeUndefined();
    expect(entry?.operatorId).toBeUndefined();
    expect(entry?.seat).toBeUndefined();
  });

  it('asks for the length, and keeps time within it', () => {
    expect(evaluateForm(sim({ durations: {} }), simCtx, ids).problems.map((p) => p.field)).toEqual([
      'simulator',
    ]);
    const over = evaluateForm(
      sim({ durations: { simulator: '1:00', simulatedInstrument: '1:30' } }),
      simCtx,
      ids,
    );
    expect(over.problems.map((p) => p.field)).toEqual(['rule:component-exceeds-total']);
  });

  it('adds a device the book does not know, once its level is chosen', () => {
    const unknown = evaluateForm(sim({ device: 'Redbird MX2' }), simCtx, ids);
    expect(unknown.problems).toEqual([
      {
        field: 'deviceLevel',
        message: 'Redbird MX2 is new: choose its level.',
        needs: 'level of Redbird MX2',
      },
    ]);
    const added = evaluateForm(
      sim({ device: 'Redbird MX2', deviceLevel: 'AATD', deviceType: 'C-172S' }),
      simCtx,
      ids,
    );
    expect(added.problems).toEqual([]);
    expect(added.newDevice).toEqual({
      id: 'dev:REDBIRD MX2',
      name: 'Redbird MX2',
      level: 'AATD',
      represents: 'C-172S',
    });
    expect(added.finished.ok && added.finished.entry.deviceId).toBe('dev:REDBIRD MX2');
    // The rules see the new device: no "not in the logbook" warning.
    expect(added.findings).toEqual([]);
  });

  it('starts the next session on the same device with the same people', () => {
    const last = makeEntry({
      id: 's1',
      kind: 'simulator',
      airframeId: undefined,
      deviceId: 'dev:FFS-EX-100',
      crew: [{ personId: 'p:example pat', role: 'instructor' }],
    });
    expect(formFromDraft(nextLeg(last), simCtx, { clockMode: 'utc' })).toMatchObject({
      profile: 'simulator',
      device: 'FFS-EX-100',
      seat: '',
      crew: [{ name: 'Pat Example', role: 'instructor' }],
    });
  });

  it('gives back an imported session unchanged, keeping what the form does not show', () => {
    const imported = makeEntry({
      id: 'ff:7',
      kind: 'simulator',
      date: '2024-03-11',
      rule: '91',
      airframeId: undefined,
      deviceId: 'dev:FFS-EX-100',
      from: 'KSLC',
      totalSource: 'typed',
      durations: {
        ...makeEntry().durations,
        total: 0,
        pic: 0,
        simulator: 240,
        simulatedInstrument: 30,
      },
      dayTakeoffs: 3,
      landings: { dayFullStop: 6, nightFullStop: 0, dayTouchAndGo: 0, nightTouchAndGo: 0 },
      approaches: [{ type: 'ILS', runway: '16L', airport: 'KSLC', note: 'ILS RWY 16L' }],
      source: { kind: 'import', batchId: 'foreflight' },
    });
    const book = makeLogbook({ ...withDevices, entries: [imported] });
    const editCtx = { ...simCtx, logbook: book };
    const state = formFromEntry(imported, editCtx, { clockMode: 'utc' });
    expect(state).toMatchObject({
      profile: 'simulator',
      device: 'FFS-EX-100',
      durations: { simulator: '4:00', simulatedInstrument: '0:30' },
      landings: null,
    });
    const same = evaluateForm(state, editCtx, ids);
    expect(same.problems).toEqual([]);
    expect(same.unchanged).toBe(true);

    const longer = evaluateForm(
      { ...state, durations: { ...state.durations, simulator: '4:30' } },
      editCtx,
      ids,
    );
    expect(longer.unchanged).toBe(false);
    expect(longer.finished.ok && longer.finished.entry).toMatchObject({
      durations: { simulator: 270, simulatedInstrument: 30 },
      dayTakeoffs: 3,
      landings: { dayFullStop: 6 },
      from: 'KSLC',
      approaches: [{ type: 'ILS', runway: '16L', airport: 'KSLC', note: 'ILS RWY 16L' }],
    });
  });

  it('fills in parts a draft kept before simulators lacks', () => {
    const old = form();
    const { device: _d, deviceLevel: _l, deviceType: _t, ...kept } = old;
    void _d;
    void _l;
    void _t;
    expect(completeForm(kept as FormState)).toEqual(old);
  });

  it('knows which entries have a form', () => {
    const flight = makeEntry({ rule: '121' });
    expect(hasForm(flight)).toBe(true);
    expect(hasForm({ ...flight, rule: '91' })).toBe(true);
    expect(
      hasForm({ ...flight, rule: '91', durations: { ...flight.durations, dualGiven: 60 } }),
    ).toBe(true);
    expect(hasForm({ ...flight, kind: 'simulator' })).toBe(true);
    expect(hasForm({ ...flight, kind: 'ground', rule: '91' })).toBe(true);
  });
});

describe('ground sessions', () => {
  it('makes a session with its length, an instructor and remarks only', () => {
    const state: FormState = {
      ...formFromDraft(newDraft('ground', '2026-06-30'), ctx, { clockMode: 'utc' }),
      durations: { groundTraining: '1:30' },
      crew: [{ name: 'Pat Example', role: 'instructor' }],
      remarks: 'Systems review',
      // Left over from another kind of entry: not part of a ground session.
      approaches: [{ type: 'ILS', runway: '34', airport: '' }],
      holds: '2',
    };
    const result = evaluateForm(state, ctx, ids);
    expect(result.problems).toEqual([]);
    expect(result.finished.ok && result.finished.entry).toMatchObject({
      kind: 'ground',
      rule: 'other',
      durations: { total: 0, groundTraining: 90 },
      crew: [{ personId: 'p:example pat', role: 'instructor' }],
      remarks: 'Systems review',
      approaches: [],
      holds: 0,
    });
    expect(
      evaluateForm({ ...state, durations: {} }, ctx, ids).problems.map((p) => p.field),
    ).toEqual(['groundTraining']);
  });

  it('gives back an imported session unchanged, and changes only what was changed', () => {
    const imported = makeEntry({
      id: 'lt:9',
      kind: 'ground',
      date: '2021-12-10',
      rule: '91',
      airframeId: undefined,
      totalSource: 'typed',
      durations: { ...makeEntry().durations, total: 0, pic: 0, groundTraining: 60 },
      holds: 1,
      remarks: 'Ground lesson',
      source: { kind: 'import', batchId: 'logten' },
    });
    const book = makeLogbook({ ...logbook, entries: [imported] });
    const editCtx = { ...ctx, logbook: book };
    const state = formFromEntry(imported, editCtx, { clockMode: 'utc' });
    expect(state).toMatchObject({ profile: 'ground', durations: { groundTraining: '1:00' } });
    expect(evaluateForm(state, editCtx, ids).unchanged).toBe(true);
    const longer = evaluateForm({ ...state, durations: { groundTraining: '1.5' } }, editCtx, ids);
    expect(longer.finished.ok && longer.finished.entry).toMatchObject({
      durations: { groundTraining: 90 },
      holds: 1,
      rule: '91',
      remarks: 'Ground lesson',
    });
  });
});

describe('GA flights', () => {
  const C172 = makeAirframe({
    id: 'af:N12345',
    registrations: [{ value: 'N12345' }],
    configurations: [{ value: 'C172' }],
  });
  const earlier = makeEntry({
    id: 'm-1',
    date: '2026-06-28',
    rule: '91',
    airframeId: 'af:N12345',
    hobbsOut: 12330,
    hobbsIn: 12345,
    tachOut: 9800,
    tachIn: 9812,
    totalSource: 'hobbs',
  });
  const gaBook = makeLogbook({
    ...logbook,
    aircraftTypes: [...logbook.aircraftTypes, makeType({ id: 'C172' })],
    airframes: [...logbook.airframes, C172],
    entries: [earlier],
  });
  const gaCtx: FormContext = { ...ctx, logbook: gaBook };

  function gaForm(overrides: Partial<FormState> = {}): FormState {
    return {
      ...formFromDraft(newDraft('ga', '2026-06-30'), gaCtx, { clockMode: 'utc' }),
      from: 'slc',
      to: 'lax',
      landings: {
        dayTakeoffs: 1,
        nightTakeoffs: 0,
        dayFullStop: 1,
        nightFullStop: 0,
        dayTouchAndGo: 0,
        nightTouchAndGo: 0,
      },
      ...overrides,
    };
  }

  it('starts in the aircraft last flown GA, under Part 91 whatever the job', () => {
    const state = formFromDraft(newDraft('ga', '2026-06-30'), gaCtx, { clockMode: 'utc' });
    expect(state).toMatchObject({ profile: 'ga', tail: 'N12345', seat: 'PIC' });
    expect(state.base.rule).toBe('91');
    expect(state.base.operatorId).toBeUndefined();
  });

  it('makes a flight from a typed total, which PIC and cross-country follow', () => {
    const result = evaluateForm(gaForm({ durations: { total: '1.5' } }), gaCtx, ids);
    expect(result.problems).toEqual([]);
    const entry = result.finished.ok ? result.finished.entry : undefined;
    expect(entry).toMatchObject({
      rule: '91',
      airframeId: 'af:N12345',
      totalSource: 'typed',
      durations: { total: 90, pic: 90 },
      dayTakeoffs: 1,
      landings: { dayFullStop: 1 },
    });
    expect(entry?.operatorId).toBeUndefined();
    expect(entry?.flightNumber).toBeUndefined();
  });

  it('offers the readings the last flight ended on, and works the total out from the hobbs', () => {
    const result = evaluateForm(gaForm({ hobbsIn: '1236.8', tachIn: '981.9' }), gaCtx, ids);
    expect(result.previous).toEqual({ hobbsIn: 12345, tachIn: 9812 });
    expect(result.problems).toEqual([]);
    expect(result.finished.ok && result.finished.entry).toMatchObject({
      hobbsOut: 12345,
      hobbsIn: 12368,
      tachOut: 9812,
      tachIn: 9819,
      totalSource: 'hobbs',
      durations: { total: 138 },
    });
  });

  it('refuses a typed total the hobbs readings disagree with, and a reading it cannot read', () => {
    const disagrees = evaluateForm(
      gaForm({ hobbsOut: '1234.5', hobbsIn: '1236.0', durations: { total: '2:00' } }),
      gaCtx,
      ids,
    );
    expect(disagrees.problems.map((p) => p.field)).toEqual(['total']);
    const unread = evaluateForm(gaForm({ hobbsIn: '12a' }), gaCtx, ids);
    expect(unread.problems.map((p) => p.field)).toContain('hobbsIn');
  });

  it('gives back an imported flight with a typed total unchanged, and changes only what was changed', () => {
    const imported = makeEntry({
      id: 'lt:4',
      date: '2026-06-29',
      rule: '91',
      airframeId: 'af:N12345',
      from: 'KSLC',
      to: 'KLAX',
      hobbsOut: 12345,
      hobbsIn: 12360,
      totalSource: 'typed',
      durations: { ...makeEntry().durations, total: 84, pic: 84, crossCountry: 84 },
      remarks: 'Pattern work',
      source: { kind: 'import', batchId: 'logten' },
    });
    const book = makeLogbook({ ...gaBook, entries: [earlier, imported] });
    const editCtx = { ...gaCtx, logbook: book };
    const state = formFromEntry(imported, editCtx, { clockMode: 'utc' });
    expect(state).toMatchObject({
      profile: 'ga',
      hobbsOut: '1234.5',
      hobbsIn: '1236.0',
      durations: { total: '1:24' },
    });
    expect(evaluateForm(state, editCtx, ids).unchanged).toBe(true);
    const edited = evaluateForm({ ...state, remarks: 'Pattern work, gusty' }, editCtx, ids);
    expect(edited.finished.ok && edited.finished.entry).toEqual({
      ...imported,
      remarks: 'Pattern work, gusty',
      updatedAt: ids.now,
    });
  });

  it('makes an instruction flight: PIC and dual given follow the total, levels in order', () => {
    const state: FormState = {
      ...formFromDraft(newDraft('instruction', '2026-06-30'), gaCtx, { clockMode: 'utc' }),
      from: 'slc',
      durations: { total: '1.2' },
      levels: ['commercial', 'private'],
      crew: [{ name: 'Pat Example', role: 'student' }],
    };
    expect(state.tail).toBe('N12345');
    const result = evaluateForm(state, gaCtx, ids);
    expect(result.problems).toEqual([]);
    expect(result.finished.ok && result.finished.entry).toMatchObject({
      rule: '91',
      durations: { total: 72, pic: 72, dualGiven: 72 },
      instructionLevels: ['private', 'commercial'],
      crew: [{ personId: 'p:example pat', role: 'student' }],
    });
    const none = evaluateForm({ ...state, levels: [] }, gaCtx, ids);
    expect(none.finished.ok && none.finished.entry.instructionLevels).toBeUndefined();
    const noDual = evaluateForm(
      { ...state, durations: { total: '1.2', dualGiven: '0' } },
      gaCtx,
      ids,
    );
    expect(noDual.problems.map((p) => p.field)).toEqual(['dualGiven']);
  });

  it('gives back an imported instruction flight unchanged, and changes only its levels', () => {
    const imported = makeEntry({
      id: 'ff:12',
      date: '2026-06-29',
      rule: '91',
      airframeId: 'af:N12345',
      from: 'KSLC',
      to: 'KSLC',
      durations: { ...makeEntry().durations, total: 84, pic: 84, dualGiven: 84 },
      instructionLevels: ['instrument'],
      source: { kind: 'import', batchId: 'foreflight' },
    });
    const book = makeLogbook({ ...gaBook, entries: [earlier, imported] });
    const editCtx = { ...gaCtx, logbook: book };
    const state = formFromEntry(imported, editCtx, { clockMode: 'utc' });
    expect(state).toMatchObject({ profile: 'instruction', levels: ['instrument'] });
    expect(evaluateForm(state, editCtx, ids).unchanged).toBe(true);
    const more = evaluateForm({ ...state, levels: ['instrument', 'private'] }, editCtx, ids);
    expect(more.finished.ok && more.finished.entry).toEqual({
      ...imported,
      instructionLevels: ['private', 'instrument'],
      updatedAt: ids.now,
    });
  });

  it('starts from the job, and switches only between forms of the same kind', () => {
    expect(startingProfile([JOB], '2026-06-30')).toBe('airline');
    expect(startingProfile([JOB], '2020-01-01')).toBe('ga');
    expect(startingProfile([], '2026-06-30')).toBe('ga');
    expect(startingProfile([{ ...JOB, rule: '91' }], '2026-06-30')).toBe('ga');
    expect(switchableProfiles('ga')).toEqual(['airline', 'ga', 'instruction']);
    expect(switchableProfiles('simulator')).toEqual(['simulator']);
  });
});

describe('passengers, the flag and event marks', () => {
  it('saves a passenger count, the flag and the marks ticked, in their own order', () => {
    const result = evaluateForm(
      form({ passengerCount: '76', flagged: true, marks: ['checkride', 'flight-review'] }),
      ctx,
      ids,
    );
    expect(result.problems).toEqual([]);
    expect(result.finished.ok && result.finished.entry).toMatchObject({
      passengerCount: 76,
      flagged: true,
      marks: ['flight-review', 'checkride'],
    });
  });

  it('leaves the fields out when none is given', () => {
    const result = evaluateForm(form({ passengerCount: '0' }), ctx, ids);
    if (!result.finished.ok) throw new Error('not finished');
    expect(result.finished.entry).not.toHaveProperty('passengerCount');
    expect(result.finished.entry).not.toHaveProperty('flagged');
    expect(result.finished.entry).not.toHaveProperty('marks');
  });

  it('asks for a whole number of passengers', () => {
    for (const passengerCount of ['2.5', '-1', 'many']) {
      const result = evaluateForm(form({ passengerCount }), ctx, ids);
      expect(result.problems.map((p) => p.field)).toContain('passengerCount');
    }
  });

  it('opens an entry with them, and saves it untouched unchanged', () => {
    const typed = evaluateForm(
      form({ passengerCount: '12', flagged: true, marks: ['ipc'] }),
      ctx,
      ids,
    );
    if (!typed.finished.ok) throw new Error('not finished');
    const entry = typed.finished.entry;
    const editCtx = { ...ctx, logbook: makeLogbook({ ...logbook, entries: [entry] }) };
    const state = formFromEntry(entry, editCtx, { clockMode: 'utc' });
    expect(state).toMatchObject({ passengerCount: '12', flagged: true, marks: ['ipc'] });
    expect(evaluateForm(state, editCtx, ids).unchanged).toBe(true);
    const unflagged = evaluateForm({ ...state, flagged: false, marks: [] }, editCtx, ids);
    if (!unflagged.finished.ok) throw new Error('not finished');
    expect(unflagged.finished.entry).not.toHaveProperty('flagged');
    expect(unflagged.finished.entry).not.toHaveProperty('marks');
    expect(unflagged.finished.entry.passengerCount).toBe(12);
  });

  it('flags a ground session, and marks a simulator session', () => {
    const ground = evaluateForm(
      {
        ...formFromDraft(newDraft('ground', '2026-06-30'), ctx, { clockMode: 'utc' }),
        durations: { groundTraining: '1:00' },
        flagged: true,
        // A ground session has no event marks or passengers.
        marks: ['ipc'],
        passengerCount: '3',
      },
      ctx,
      ids,
    );
    expect(ground.finished.ok && ground.finished.entry).toMatchObject({ flagged: true });
    expect(ground.finished.ok && ground.finished.entry).not.toHaveProperty('marks');
    expect(ground.finished.ok && ground.finished.entry).not.toHaveProperty('passengerCount');
  });

  it('does not carry them to the next leg', () => {
    const last = makeEntry({ id: 'e1', date: '2026-06-30', rule: '121', to: 'KLAX' });
    const state = formFromDraft(
      nextLeg({ ...last, passengerCount: 50, flagged: true, marks: ['checkride'] }),
      ctx,
      { clockMode: 'utc' },
    );
    expect(state).toMatchObject({ passengerCount: '', flagged: false, marks: [] });
  });

  it('fills them in for a form saved before they existed', () => {
    const saved = form();
    const old = { ...saved } as Partial<FormState>;
    delete old.passengerCount;
    delete old.flagged;
    delete old.marks;
    expect(completeForm(old as FormState)).toMatchObject({
      passengerCount: '',
      flagged: false,
      marks: [],
    });
  });
});

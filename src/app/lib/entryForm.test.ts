import { describe, expect, it } from 'vitest';
import { airlineDirectory, type EmploymentPeriod } from '@core/airlines';
import type { Airport, AirportLookup } from '@core/airports';
import { newDraft, nextLeg, returnTrip } from '@core/entries';
import { makeAirframe, makeEntry, makeLogbook, makeType } from '@core/validation/testing';
import {
  airframeForTail,
  evaluateForm,
  formFromDraft,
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

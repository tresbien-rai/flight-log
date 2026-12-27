import { describe, expect, it } from 'vitest';
import type { Airport, AirportLookup } from '../airports';
import type { EmploymentPeriod } from '../airlines';
import { makeEntry } from '../validation/testing';
import {
  draftFromEntry,
  finishDraft,
  newDraft,
  nextLeg,
  returnTrip,
  type EntryDraft,
  type FinishedDraft,
} from './drafts';

const AIRPORTS: Airport[] = [
  { ident: 'KSLC', iata: 'SLC', lat: 40.79, lon: -111.98, tz: 'America/Denver' },
  { ident: 'KLAX', iata: 'LAX', lat: 33.94, lon: -118.41, tz: 'America/Los_Angeles' },
  { ident: 'KOGD', iata: 'OGD', lat: 41.2, lon: -112.01, tz: 'America/Denver' },
];
const airports: AirportLookup = (id) =>
  AIRPORTS.find((a) => a.ident === id.toUpperCase() || a.iata === id.toUpperCase());

const ctx = { airports, now: '2026-11-29T22:00Z', newId: 'new-1' };
const SKYWEST: EmploymentPeriod = {
  id: 'j',
  airline: 'SKW',
  from: '2021-07-15',
  seat: 'PIC',
  rule: '121',
};

function finished(result: FinishedDraft) {
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result;
}

/** An afternoon SLC–LAX leg (local times about 13:00–14:47 MDT / 12:47 PDT). */
function slcLax(overrides: EntryDraft['fields'] = {}): EntryDraft {
  const draft = newDraft('airline', '2026-06-30', SKYWEST);
  draft.fields = {
    ...draft.fields,
    from: 'KSLC',
    to: 'KLAX',
    airframeId: 'af:N123SY',
    flightNumber: 'SKW5123',
    marketingCarrier: 'DL',
    out: '2026-06-30T19:00Z',
    off: '2026-06-30T19:12Z',
    on: '2026-06-30T20:38Z',
    in: '2026-06-30T20:47Z',
    pilotFlying: true,
    ...overrides,
  };
  return draft;
}

describe('newDraft', () => {
  it('takes the employer’s rule, seat and operator for an airline leg', () => {
    expect(newDraft('airline', '2026-06-30', SKYWEST).fields).toEqual({
      kind: 'flight',
      date: '2026-06-30',
      source: { kind: 'manual' },
      rule: '121',
      seat: 'PIC',
      operatorId: 'SKW',
    });
  });

  it('uses the profile’s defaults otherwise', () => {
    expect(newDraft('ga', '2026-06-30', SKYWEST).fields).toMatchObject({ rule: '91', seat: 'PIC' });
    expect(newDraft('ga', '2026-06-30', SKYWEST).fields.operatorId).toBeUndefined();
    expect(newDraft('simulator', '2026-06-30').fields).toEqual({
      kind: 'simulator',
      date: '2026-06-30',
      source: { kind: 'manual' },
    });
  });
});

describe('finishDraft for an airline leg', () => {
  it('works out the total, PIC, cross-country, night and the PF landing', () => {
    const { entry, derived } = finished(finishDraft(slcLax(), ctx));
    expect(entry).toMatchObject({
      id: 'new-1',
      kind: 'flight',
      date: '2026-06-30',
      rule: '121',
      seat: 'PIC',
      totalSource: 'block',
      dayTakeoffs: 1,
      nightTakeoffs: 0,
      landings: { dayFullStop: 1, nightFullStop: 0 },
      goArounds: 0,
      source: { kind: 'manual' },
      createdAt: ctx.now,
      updatedAt: ctx.now,
    });
    expect(entry.durations).toMatchObject({
      total: 107,
      pic: 107,
      sic: 0,
      crossCountry: 107,
      crossCountry50: 107,
      night: 0,
    });
    expect(derived).toEqual(
      expect.arrayContaining([
        'total',
        'pic',
        'crossCountry',
        'crossCountry50',
        'takeoffsLandings',
      ]),
    );
  });

  it('dates a leg by the local date at departure', () => {
    // 22:30 MDT on 30 June is 04:30Z on 1 July.
    const { entry } = finished(
      finishDraft(
        slcLax({
          date: '2026-07-01',
          out: '2026-07-01T04:30Z',
          off: '2026-07-01T04:40Z',
          on: '2026-07-01T06:05Z',
          in: '2026-07-01T06:12Z',
        }),
        ctx,
      ),
    );
    expect(entry.date).toBe('2026-06-30');
    expect(entry.durations.night).toBe(102);
    expect(entry).toMatchObject({ nightTakeoffs: 1, landings: { nightFullStop: 1 } });
  });

  it('keeps what the pilot typed', () => {
    const { entry } = finished(
      finishDraft(
        slcLax({
          durations: { night: 10, crossCountry: 0 },
          dayTakeoffs: 0,
          nightTakeoffs: 0,
          landings: { dayTouchAndGo: 3 },
        }),
        ctx,
      ),
    );
    expect(entry.durations.night).toBe(10);
    expect(entry.durations.crossCountry).toBe(0);
    expect(entry.dayTakeoffs).toBe(0);
    expect(entry.landings).toEqual({
      dayFullStop: 0,
      nightFullStop: 0,
      dayTouchAndGo: 3,
      nightTouchAndGo: 0,
    });
  });

  it('gives a PM leg no takeoffs or landings, and an SIC leg SIC time', () => {
    const { entry } = finished(finishDraft(slcLax({ pilotFlying: false, seat: 'SIC' }), ctx));
    expect(entry).toMatchObject({ dayTakeoffs: 0, landings: { dayFullStop: 0 } });
    expect(entry.durations).toMatchObject({ pic: 0, sic: 107 });
  });

  it('counts go-arounds from their events', () => {
    const { entry } = finished(
      finishDraft(
        slcLax({
          events: [
            { kind: 'go-around', reason: 'Unstable at 500 ft' },
            { kind: 'missed-approach', reason: 'Below minimums' },
          ],
        }),
        ctx,
      ),
    );
    expect(entry.goArounds).toBe(2);
    expect(entry.events).toHaveLength(2);
  });

  it('does not count a short hop as over 50 NM', () => {
    const { entry } = finished(finishDraft(slcLax({ to: 'KOGD' }), ctx));
    expect(entry.durations.crossCountry).toBe(107);
    expect(entry.durations.crossCountry50).toBe(0);
  });

  it('says what is missing or wrong, and saves nothing', () => {
    const result = finishDraft(
      slcLax({ airframeId: undefined, from: undefined, off: '2026-06-30T18:50Z' }),
      ctx,
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.problems.map((p) => p.field).sort()).toEqual([
      'airframeId',
      'from',
      'off',
    ]);
  });

  it('needs an arrival airport and PF or PM on an airline leg', () => {
    const result = finishDraft(slcLax({ to: undefined, pilotFlying: undefined }), ctx);
    expect(!result.ok && result.problems.map((p) => [p.field, p.needs])).toEqual([
      ['to', 'arrival airport'],
      ['pilotFlying', 'PF or PM'],
    ]);
    // A GA flight without one is a local flight.
    const local = newDraft('ga', '2026-06-30');
    local.fields = { ...local.fields, from: 'KSLC', airframeId: 'a1', durations: { total: 60 } };
    expect(finishDraft(local, ctx).ok).toBe(true);
  });

  it('does not ask an edit for what the stored leg never had', () => {
    const bare = slcLax({ to: undefined, pilotFlying: undefined });
    const stored = {
      ...finished(finishDraft(slcLax(), ctx)).entry,
      to: undefined,
      pilotFlying: undefined,
    };
    expect(finishDraft(bare, { ...ctx, stored }).ok).toBe(true);
    // Clearing one that was stored is another matter.
    const whole = finished(finishDraft(slcLax(), ctx)).entry;
    expect(finishDraft(bare, { ...ctx, stored: whole }).ok).toBe(false);
  });

  it('asks for the times that would give the total, by name', () => {
    const needs = (o: EntryDraft['fields']) => {
      const result = finishDraft(slcLax({ off: undefined, on: undefined, ...o }), ctx);
      return result.ok ? [] : result.problems.flatMap((p) => p.needs ?? []);
    };
    expect(needs({ in: undefined })).toEqual(['In time']);
    expect(needs({ out: undefined })).toEqual(['Out time']);
    expect(needs({ out: undefined, in: undefined, pilotFlying: false })).toEqual([
      'Out and In times',
    ]);
  });

  it('refuses a typed total that disagrees with the block times', () => {
    const result = finishDraft(slcLax({ durations: { total: 100 } }), ctx);
    expect(!result.ok && result.problems[0]).toMatchObject({
      field: 'total',
      message: 'The total (1:40) differs from the block times (1:47).',
    });
  });

  it('keeps a total the entry says was typed, as an imported entry being edited does', () => {
    const result = finished(
      finishDraft(slcLax({ totalSource: 'typed', durations: { total: 100 } }), ctx),
    );
    expect(result.entry.durations.total).toBe(100);
    expect(result.entry.totalSource).toBe('typed');
  });

  it('asks for day or night when PF has no times', () => {
    const result = finishDraft(
      slcLax({
        out: undefined,
        off: undefined,
        on: undefined,
        in: undefined,
        durations: { total: 107 },
      }),
      ctx,
    );
    expect(!result.ok && result.problems.map((p) => p.field)).toEqual(['takeoffsLandings']);
  });

  it('notes an unknown airport, and then needs the landings typed', () => {
    const unknown = finishDraft(slcLax({ to: 'KZZZ' }), ctx);
    expect(unknown.notes).toEqual([{ field: 'to', message: 'KZZZ is not a known airport.' }]);
    expect(!unknown.ok && unknown.problems[0]?.message).toMatch(/Without a known airport/);
    const typed = finished(
      finishDraft(slcLax({ to: 'KZZZ', dayTakeoffs: 1, landings: { dayFullStop: 1 } }), ctx),
    );
    expect(typed.entry.landings.dayFullStop).toBe(1);
  });
});

describe('finishDraft for the other profiles', () => {
  it('fills PIC and dual given from a typed total for instruction', () => {
    const draft = newDraft('instruction', '2026-06-30');
    draft.fields = {
      ...draft.fields,
      from: 'KOGD',
      to: 'KOGD',
      airframeId: 'a1',
      durations: { total: 72 },
    };
    const { entry } = finished(finishDraft(draft, ctx));
    expect(entry.durations).toMatchObject({ total: 72, pic: 72, dualGiven: 72, crossCountry: 0 });
    expect(entry.rule).toBe('91');
  });

  it('takes a GA total from the hobbs', () => {
    const draft = newDraft('ga', '2026-06-30');
    draft.fields = {
      ...draft.fields,
      from: 'KOGD',
      airframeId: 'a1',
      hobbsOut: 12340,
      hobbsIn: 12353,
    };
    const { entry } = finished(finishDraft(draft, ctx));
    expect(entry).toMatchObject({ totalSource: 'hobbs', durations: { total: 78, pic: 78 } });
  });

  it('prefers the hobbs to block times on a GA flight, and refuses a typed total against it', () => {
    const draft = newDraft('ga', '2026-06-30');
    draft.fields = {
      ...draft.fields,
      from: 'KOGD',
      airframeId: 'a1',
      out: '2026-06-30T16:00Z',
      in: '2026-06-30T17:30Z',
      hobbsOut: 12340,
      hobbsIn: 12353,
    };
    expect(finished(finishDraft(draft, ctx)).entry).toMatchObject({
      totalSource: 'hobbs',
      durations: { total: 78 },
    });
    const typed = { ...draft, fields: { ...draft.fields, durations: { total: 90 } } };
    const result = finishDraft(typed, ctx);
    expect(!result.ok && result.problems.map((p) => p.field)).toEqual(['total']);
    const agrees = { ...draft, fields: { ...draft.fields, durations: { total: 78 } } };
    expect(finished(finishDraft(agrees, ctx)).entry.totalSource).toBe('hobbs');
    // An airline leg still takes its total from block times.
    const airline = {
      profile: 'airline' as const,
      fields: { ...draft.fields, to: 'KSLC', pilotFlying: false },
    };
    expect(finished(finishDraft(airline, ctx)).entry).toMatchObject({
      totalSource: 'block',
      durations: { total: 90 },
    });
  });

  it('makes a simulator session with no total and no airports', () => {
    const draft = newDraft('simulator', '2026-06-30');
    draft.fields = { ...draft.fields, deviceId: 'dev:CRJ FFS', durations: { simulator: 240 } };
    const { entry } = finished(finishDraft(draft, ctx));
    expect(entry).toMatchObject({ kind: 'simulator', durations: { total: 0, simulator: 240 } });
    const empty = newDraft('simulator', '2026-06-30');
    const result = finishDraft(empty, ctx);
    expect(!result.ok && result.problems.map((p) => p.field)).toEqual(['deviceId', 'simulator']);
  });

  it('makes a ground session with its length only, and no aircraft or airports', () => {
    const draft = newDraft('ground', '2026-06-30');
    expect(draft.fields).toEqual({
      kind: 'ground',
      date: '2026-06-30',
      source: { kind: 'manual' },
    });
    draft.fields = { ...draft.fields, durations: { groundTraining: 90 } };
    const { entry } = finished(finishDraft(draft, ctx));
    expect(entry).toMatchObject({
      kind: 'ground',
      rule: 'other',
      durations: { total: 0, groundTraining: 90, pic: 0 },
    });
    const result = finishDraft(newDraft('ground', '2026-06-30'), ctx);
    expect(!result.ok && result.problems.map((p) => p.field)).toEqual(['groundTraining']);
  });
});

describe('nextLeg and returnTrip', () => {
  const previous = finished(
    finishDraft(slcLax({ crew: [{ personId: 'p:pat example', role: 'SIC' }] }), ctx),
  ).entry;

  it('start the next leg where the last one landed, with the same aircraft and crew', () => {
    const next = nextLeg(previous);
    expect(next.profile).toBe('airline');
    expect(next.fields).toEqual({
      kind: 'flight',
      rule: '121',
      date: '2026-06-30',
      source: { kind: 'manual' },
      crew: [{ personId: 'p:pat example', role: 'SIC' }],
      airframeId: 'af:N123SY',
      seat: 'PIC',
      operatorId: 'SKW',
      marketingCarrier: 'DL',
      from: 'KLAX',
    });
  });

  it('keep an instruction flight on the instruction profile, with its levels', () => {
    const lesson = {
      ...previous,
      rule: '91' as const,
      durations: { ...previous.durations, dualGiven: previous.durations.total },
      instructionLevels: ['private' as const],
    };
    const next = nextLeg(lesson);
    expect(next.profile).toBe('instruction');
    expect(next.fields.instructionLevels).toEqual(['private']);
    expect(next.fields.instructionLevels).not.toBe(lesson.instructionLevels);
  });

  it('send a turn back where it came from', () => {
    expect(returnTrip(previous).fields).toMatchObject({ from: 'KLAX', to: 'KSLC' });
  });

  it('do not carry times, PF or the flight number', () => {
    const next = nextLeg(previous).fields;
    for (const key of ['out', 'in', 'pilotFlying', 'flightNumber', 'durations', 'id'] as const) {
      expect(next[key]).toBeUndefined();
    }
  });

  it('make the next leg a finished entry once its own details are in', () => {
    const draft = returnTrip(previous);
    draft.fields = {
      ...draft.fields,
      flightNumber: 'SKW5124',
      out: '2026-06-30T21:30Z',
      in: '2026-06-30T23:05Z',
      pilotFlying: false,
    };
    const { entry } = finished(finishDraft(draft, { ...ctx, newId: 'new-2' }));
    expect(entry).toMatchObject({
      id: 'new-2',
      from: 'KLAX',
      to: 'KSLC',
      durations: { total: 95 },
    });
  });
});

describe('draftFromEntry', () => {
  it('keeps every value of an entry being edited', () => {
    const original = makeEntry({ durations: { night: 5 } });
    const { entry } = finished(
      finishDraft(draftFromEntry(original), { ...ctx, airports: undefined }),
    );
    expect(entry).toEqual({ ...original, updatedAt: ctx.now });
  });
});

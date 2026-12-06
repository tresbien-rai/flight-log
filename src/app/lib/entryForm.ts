/**
 * The entry form's state and how it becomes a draft. Pure (no React, no DOM), so it can be
 * tested on its own; the form screen only keeps a `FormState` and shows `evaluateForm`'s result.
 * See docs/DESIGN.md §5.
 */
import {
  applyAircraftEdits,
  newAirframe,
  NO_EDITS,
  typeChangeOn,
  type TypeChange,
} from '@core/aircraft';
import {
  employmentOn,
  operatorOf,
  readFlightNumber,
  type AirlineDirectory,
  type EmploymentPeriod,
} from '@core/airlines';
import type { AirportLookup } from '@core/airports';
import {
  finishDraft,
  resolveClock,
  type ClockInputs,
  type ClockMode,
  type DraftFields,
  type DraftProblem,
  type EntryDraft,
  type FinishedDraft,
} from '@core/entries';
import { nameKey, parseName } from '@core/importers';
import {
  valueOn,
  type Airframe,
  type Approach,
  type ApproachType,
  type CrewRole,
  type DurationField,
  type Entry,
  type EntryEvent,
  type Logbook,
  type Person,
  type Seat,
} from '@core/model';
import type { ProfileId } from '@core/profiles';
import { parseDuration } from '@core/time';
import { validateEntry, type Finding } from '@core/validation';

/** Durations the pilot may type over what is worked out. */
export const TYPED_DURATIONS = [
  'night',
  'actualInstrument',
  'simulatedInstrument',
  'pic',
  'sic',
  'crossCountry',
] as const satisfies readonly DurationField[];
export type TypedDuration = (typeof TYPED_DURATIONS)[number];

export interface CrewRow {
  name: string;
  role: CrewRole;
}

export interface ApproachRow {
  type: ApproachType;
  runway: string;
  /** Blank means the arrival airport. */
  airport: string;
}

export interface LandingCounts {
  dayTakeoffs: number;
  nightTakeoffs: number;
  dayFullStop: number;
  nightFullStop: number;
  dayTouchAndGo: number;
  nightTouchAndGo: number;
}

export interface FormState {
  profile: ProfileId;
  /**
   * What the form does not show but the entry carries: the operator, the rule, an existing
   * entry's id and creation time when editing.
   */
  base: DraftFields;
  date: string;
  /** As typed: `5123`, `DL5123` or `SKW5123`. */
  flightNumber: string;
  /** The partner's IATA code chosen for this flight, or blank. */
  partner: string;
  tail: string;
  /** The type the tail is in on this flight; blank keeps the type it has. */
  typeId: string;
  from: string;
  to: string;
  clockMode: ClockMode;
  times: ClockInputs;
  seat: Seat | '';
  pilotFlying: boolean;
  /** Null: worked out from PF and the times. */
  landings: LandingCounts | null;
  approaches: ApproachRow[];
  events: EntryEvent[];
  crew: CrewRow[];
  /** Typed over what is worked out; blank keeps the worked-out value. */
  durations: Partial<Record<TypedDuration, string>>;
  holds: string;
  route: string;
  remarks: string;
}

export interface FormContext {
  airports?: AirportLookup;
  /** My logbook as read (aircraft edits and corrections applied). */
  logbook?: Logbook;
  employment: readonly EmploymentPeriod[];
  airlines: AirlineDirectory;
}

export interface FormEvaluation {
  draft: EntryDraft;
  finished: FinishedDraft;
  /**
   * Problems with what was typed, `finished`'s, and the errors the validation rules find in the
   * finished entry (DESIGN §6): any of them keeps Save off.
   */
  problems: DraftProblem[];
  notes: DraftProblem[];
  /** The rules' warnings and notes on the finished entry: shown, but saving is allowed. */
  findings: Finding[];
  airframe?: Airframe;
  /** A tail the book does not know yet, to add to the aircraft list on saving. */
  newAirframe?: Airframe;
  /** The conversion the chosen type implies for a known tail. */
  typeChange?: TypeChange & { airframeId: string };
  /** The type the tail has on the date, before any change. */
  currentType?: string;
  newPeople: Person[];
}

const upper = (s: string) => s.trim().toUpperCase();

/** `6` → `06`, `24r` → `24R`; undefined when it is not a runway. */
export function runwayOf(text: string): string | undefined | null {
  const s = upper(text);
  if (s === '') return undefined;
  const m = /^(\d{1,2})([LCR]?)$/.exec(s);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 36) return null;
  return `${m[1]!.padStart(2, '0')}${m[2]}`;
}

/** The airframe that wears `tail`, preferring one that wears it on the date. */
export function airframeForTail(
  logbook: Logbook | undefined,
  tail: string,
  date: string,
): Airframe | undefined {
  const wanted = upper(tail);
  if (!wanted || !logbook) return undefined;
  const wearing = logbook.airframes.filter((f) => f.registrations.some((r) => r.value === wanted));
  return wearing.find((f) => valueOn(f.registrations, date) === wanted) ?? wearing[0];
}

/** Turns the form into a draft and checks it, without saving anything. */
export function evaluateForm(
  state: FormState,
  ctx: FormContext,
  ids: { now: string; newId: string },
): FormEvaluation {
  const problems: DraftProblem[] = [];
  const from = upper(state.from);
  const to = upper(state.to);
  const fromAirport = from ? ctx.airports?.(from) : undefined;
  const toAirport = to ? ctx.airports?.(to) : undefined;

  const fields: DraftFields = {
    ...state.base,
    kind: 'flight',
    date: state.date,
    source: state.base.source ?? { kind: 'manual' },
  };
  for (const key of [
    'from',
    'to',
    'flightNumber',
    'marketingCarrier',
    'airframeId',
    'seat',
    'out',
    'off',
    'on',
    'in',
    'route',
    'remarks',
    'durations',
    'dayTakeoffs',
    'nightTakeoffs',
    'landings',
    'events',
  ] as const) {
    delete fields[key];
  }
  if (from) fields.from = fromAirport?.ident ?? from;
  if (to) fields.to = toAirport?.ident ?? to;

  // Rule and operator from the job on the date, unless the entry already has them.
  const job = employmentOn(ctx.employment, state.date);
  if (!fields.rule && job) fields.rule = job.rule;
  if (!fields.operatorId && job) fields.operatorId = job.airline;

  // Flight number.
  const read = readFlightNumber(
    state.flightNumber,
    job ? operatorOf(job, ctx.airlines) : undefined,
    state.partner,
  );
  if (read.ok) {
    fields.flightNumber = read.flightNumber;
    if (read.marketingCarrier) fields.marketingCarrier = read.marketingCarrier;
  } else if (read.reason === 'no-employer') {
    problems.push({
      field: 'flightNumber',
      message:
        'Add your job in Settings → Employment, or type the airline’s code with the number (SKW5123).',
    });
  } else if (read.reason === 'not-a-flight-number') {
    problems.push({ field: 'flightNumber', message: 'That is not a flight number.' });
  }

  // Aircraft.
  const tail = upper(state.tail);
  const airframe = airframeForTail(ctx.logbook, tail, state.date);
  let newFrame: Airframe | undefined;
  let typeChange: FormEvaluation['typeChange'];
  const currentType = airframe ? valueOn(airframe.configurations, state.date) : undefined;
  if (airframe) {
    fields.airframeId = airframe.id;
    if (state.typeId && state.typeId !== currentType) {
      const change = typeChangeOn(airframe, state.date, state.typeId);
      if (change) typeChange = { ...change, airframeId: airframe.id };
    }
  } else if (tail) {
    if (!state.typeId) {
      problems.push({ field: 'typeId', message: `${tail} is new: choose its type.` });
    } else {
      newFrame = newAirframe(tail, state.typeId);
      fields.airframeId = newFrame.id;
    }
  }

  // Times.
  const { clock, errors } = resolveClock(state.date, state.times, state.clockMode, {
    from: fromAirport?.tz,
    to: toAirport?.tz,
  });
  Object.assign(fields, clock);
  for (const [field, message] of Object.entries(errors)) problems.push({ field, message });

  if (state.seat) fields.seat = state.seat;
  fields.pilotFlying = state.pilotFlying;

  // Typed durations.
  const durations: Partial<Record<DurationField, number>> = {};
  for (const field of TYPED_DURATIONS) {
    const text = state.durations[field];
    if (text === undefined || text.trim() === '') continue;
    const minutes = parseDuration(text);
    if (minutes === null) {
      problems.push({ field, message: 'Type hours as 1.5 or 1:30.' });
      continue;
    }
    durations[field] = minutes;
  }
  if (Object.keys(durations).length > 0) fields.durations = durations;

  if (state.landings) {
    const l = state.landings;
    fields.dayTakeoffs = l.dayTakeoffs;
    fields.nightTakeoffs = l.nightTakeoffs;
    fields.landings = {
      dayFullStop: l.dayFullStop,
      nightFullStop: l.nightFullStop,
      dayTouchAndGo: l.dayTouchAndGo,
      nightTouchAndGo: l.nightTouchAndGo,
    };
  }

  // Approaches, go-arounds, holds.
  const approaches: Approach[] = [];
  state.approaches.forEach((row, i) => {
    const runway = runwayOf(row.runway);
    if (runway === null) {
      problems.push({ field: `approach-${i}`, message: 'A runway is 1 to 36 with L, C or R.' });
    }
    const approach: Approach = { type: row.type };
    if (runway) approach.runway = runway;
    const airport = upper(row.airport) || fields.to || fields.from;
    if (airport) approach.airport = airport;
    approaches.push(approach);
  });
  fields.approaches = approaches;
  if (state.events.length > 0) {
    fields.events = state.events.map((e) => {
      const reason = e.reason?.trim();
      return reason ? { kind: e.kind, reason } : { kind: e.kind };
    });
  }
  if (state.holds.trim() !== '') {
    const holds = Number(state.holds);
    if (!Number.isInteger(holds) || holds < 0) {
      problems.push({ field: 'holds', message: 'Holds is a whole number.' });
    } else fields.holds = holds;
  }
  if (state.route.trim()) fields.route = state.route.trim();
  if (state.remarks.trim()) fields.remarks = state.remarks.trim();

  // Crew: people the book knows, and new ones.
  const known = new Set(ctx.logbook?.people.map((p) => p.id));
  const newPeople: Person[] = [];
  fields.crew = state.crew.flatMap((row) => {
    const key = nameKey(row.name);
    if (key === '') return [];
    const personId = `p:${key}`;
    if (!known.has(personId) && !newPeople.some((p) => p.id === personId)) {
      const { given, family } = parseName(row.name);
      newPeople.push({ id: personId, name: row.name.trim(), givenName: given, familyName: family });
    }
    return [{ personId, role: row.role }];
  });

  const draft: EntryDraft = { profile: state.profile, fields };
  const finished = finishDraft(draft, { airports: ctx.airports, now: ids.now, newId: ids.newId });
  const all = [...problems, ...(finished.ok ? [] : finished.problems)];
  const findings =
    finished.ok && all.length === 0
      ? checkEntry(finished.entry, ctx, { newFrame, typeChange, newPeople })
      : [];
  for (const f of findings) {
    if (f.severity === 'error') all.push({ field: `rule:${f.ruleId}`, message: f.message });
  }
  const evaluation: FormEvaluation = {
    draft,
    finished,
    problems: all,
    notes: finished.notes,
    findings: findings.filter((f) => f.severity !== 'error'),
    newPeople,
  };
  if (airframe) evaluation.airframe = airframe;
  if (newFrame) evaluation.newAirframe = newFrame;
  if (typeChange) evaluation.typeChange = typeChange;
  if (currentType) evaluation.currentType = currentType;
  return evaluation;
}

/**
 * `finishDraft` already reports an unknown airport as a note; the rule would say it twice.
 * Other rules it covers (times in order, components within total) cannot fire once it passes.
 */
const COVERED_BY_DRAFT = ['unknown-airport'];

/**
 * The validation rules' findings on a finished entry, in My logbook as it will be once saved:
 * with the new aircraft, the type change and the new people the form adds.
 */
function checkEntry(
  entry: Entry,
  ctx: FormContext,
  adds: {
    newFrame?: Airframe;
    typeChange?: TypeChange & { airframeId: string };
    newPeople: Person[];
  },
): Finding[] {
  const base: Logbook = ctx.logbook ?? {
    entries: [],
    airframes: [],
    aircraftTypes: [],
    devices: [],
    people: [],
  };
  const withAircraft = applyAircraftEdits(base, {
    ...NO_EDITS,
    added: adds.newFrame ? { [adds.newFrame.id]: adds.newFrame } : {},
    airframes: adds.typeChange
      ? { [adds.typeChange.airframeId]: { configurations: adds.typeChange.configurations } }
      : {},
  });
  const book: Logbook = { ...withAircraft, people: [...withAircraft.people, ...adds.newPeople] };
  return validateEntry(entry, book, { airports: ctx.airports, disabled: COVERED_BY_DRAFT });
}

/** A form for a draft: blank, from Next leg or Return trip, or (later) an entry being edited. */
export function formFromDraft(
  draft: EntryDraft,
  ctx: FormContext,
  defaults: { clockMode: ClockMode },
): FormState {
  const f = draft.fields;
  const date = f.date ?? '';
  const frame = f.airframeId
    ? ctx.logbook?.airframes.find((a) => a.id === f.airframeId)
    : undefined;
  const people = new Map(ctx.logbook?.people.map((p) => [p.id, p]));
  const job = employmentOn(ctx.employment, date);
  const base: DraftFields = {};
  for (const key of ['id', 'rule', 'operatorId', 'createdAt', 'source', 'acknowledged'] as const) {
    if (f[key] !== undefined) (base as Record<string, unknown>)[key] = f[key];
  }
  return {
    profile: draft.profile,
    base,
    date,
    flightNumber: '',
    partner: f.marketingCarrier ?? '',
    tail: frame ? (valueOn(frame.registrations, date) ?? frame.registrations[0]?.value ?? '') : '',
    typeId: '',
    from: f.from ?? '',
    to: f.to ?? '',
    clockMode: defaults.clockMode,
    times: {},
    seat: f.seat ?? job?.seat ?? '',
    pilotFlying: false,
    landings: null,
    approaches: [],
    events: [],
    crew: (f.crew ?? []).map((c) => {
      const person = people.get(c.personId);
      return { name: person?.name ?? c.personId.replace(/^p:/, ''), role: c.role };
    }),
    durations: {},
    holds: '',
    route: '',
    remarks: '',
  };
}

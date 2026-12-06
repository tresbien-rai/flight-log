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
  clockInputsOf,
  editBetween,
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
  DURATION_FIELDS,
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
import { PROFILES, profileFor, type ProfileId } from '@core/profiles';
import { formatHM, parseDuration } from '@core/time';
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

/**
 * An existing entry being edited: the entry as stored, and the form as first filled from it.
 * A part of the form left as it was keeps the entry's own values (see `KEPT`), so opening and
 * saving an entry changes nothing.
 */
export interface Editing {
  entry: Entry;
  loaded: Omit<FormState, 'editing'>;
}

export interface FormState {
  profile: ProfileId;
  /** Set when the form edits an existing entry rather than making a new one. */
  editing?: Editing;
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
  /** When editing: true while the entry would be saved exactly as it is stored. */
  unchanged: boolean;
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

  // Typed durations, over those the form does not show (kept from an edited entry).
  const durations: Partial<Record<DurationField, number>> = { ...state.base.durations };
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

  // Editing: the parts of the form left as they were keep the entry's own values.
  if (state.editing) {
    const { entry, loaded } = state.editing;
    // A total carried from the entry stands while its times do; new times give a new total.
    const timesTouched = !(['times', 'clockMode', 'date', 'from', 'to'] as const).every((key) =>
      same(state[key], loaded[key]),
    );
    if (timesTouched && fields.out && fields.in && fields.durations?.total !== undefined) {
      const { total, ...rest } = fields.durations;
      void total;
      fields.durations = rest;
      delete fields.totalSource;
    }
    for (const part of KEPT) {
      if (!part.inputs.every((key) => same(state[key], loaded[key]))) continue;
      const target = fields as Record<string, unknown>;
      for (const key of part.keys) {
        const value = entry[key];
        if (value === undefined) delete target[key];
        else target[key] = structuredClone(value);
      }
      for (let i = problems.length - 1; i >= 0; i--) {
        if (part.problems(problems[i]!.field)) problems.splice(i, 1);
      }
      if (part.keys.includes('airframeId')) {
        newFrame = undefined;
        typeChange = undefined;
      }
      if (part.keys.includes('crew')) newPeople.length = 0;
    }
  }

  const draft: EntryDraft = { profile: state.profile, fields };
  const finished = finishDraft(draft, { airports: ctx.airports, now: ids.now, newId: ids.newId });
  let unchanged = false;
  if (state.editing && finished.ok) {
    const { entry, loaded } = state.editing;
    const out = finished.entry;
    // What the form works out from untouched times stands as stored: the logbook date, and
    // where the total came from (imports say `typed` even when the block times agree).
    const timesKept = (['date', 'times', 'clockMode', 'from', 'to'] as const).every((key) =>
      same(state[key], loaded[key]),
    );
    if (timesKept) out.date = entry.date;
    if (out.durations.total === entry.durations.total) out.totalSource = entry.totalSource;
    else {
      finished.notes.push({
        field: 'total',
        message: `The total changes from ${formatHM(entry.durations.total)} to ${formatHM(out.durations.total)}.`,
      });
    }
    out.createdAt = entry.createdAt;
    unchanged =
      editBetween(entry, out, ids.now) === undefined &&
      newPeople.length === 0 &&
      !newFrame &&
      !typeChange;
  }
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
    unchanged,
    newPeople,
  };
  if (airframe) evaluation.airframe = airframe;
  if (newFrame) evaluation.newAirframe = newFrame;
  if (typeChange) evaluation.typeChange = typeChange;
  if (currentType) evaluation.currentType = currentType;
  return evaluation;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function withoutDurations(base: DraftFields): DraftFields {
  const { durations, ...rest } = base;
  void durations;
  return rest;
}

/**
 * An edit that takes the total from block times instead of the total the entry carries: for a
 * typed total that disagrees with them. Undefined when there is no such total to replace.
 */
export function withBlockTotal(state: FormState): FormState | undefined {
  const total = state.base.durations?.total;
  if (total === undefined || !state.editing?.entry.out || !state.editing.entry.in) return undefined;
  const { total: _t, ...durations } = state.base.durations ?? {};
  void _t;
  const base: DraftFields = { ...state.base, durations };
  delete base.totalSource;
  if (Object.keys(durations).length === 0) delete base.durations;
  return { ...state, base };
}

/**
 * The parts of the form that, left as they were when an entry was opened for editing, keep the
 * entry's stored values rather than reading the form again. Reading them again can change an
 * entry nobody touched: an imported flight number converted by the employer, an approach given
 * the arrival airport, times rewritten, remarks trimmed. Durations and landings are not here:
 * they follow the times and airports (`formFromEntry` types in what differs).
 */
const KEPT: readonly {
  inputs: readonly (keyof Omit<FormState, 'editing'>)[];
  keys: readonly (keyof Entry)[];
  /** Problems this part's inputs can raise, dropped with them. */
  problems: (field: string) => boolean;
}[] = [
  {
    inputs: ['flightNumber', 'partner', 'date'],
    keys: ['flightNumber', 'marketingCarrier'],
    problems: (f) => f === 'flightNumber',
  },
  { inputs: ['tail', 'typeId', 'date'], keys: ['airframeId'], problems: (f) => f === 'typeId' },
  { inputs: ['from', 'to'], keys: ['from', 'to'], problems: () => false },
  {
    inputs: ['times', 'clockMode', 'date', 'from', 'to'],
    keys: ['out', 'off', 'on', 'in'],
    problems: (f) => f === 'out' || f === 'off' || f === 'on' || f === 'in',
  },
  { inputs: ['seat'], keys: ['seat'], problems: () => false },
  { inputs: ['pilotFlying'], keys: ['pilotFlying'], problems: () => false },
  {
    inputs: ['approaches', 'from', 'to'],
    keys: ['approaches'],
    problems: (f) => f.startsWith('approach-'),
  },
  { inputs: ['events'], keys: ['events'], problems: () => false },
  { inputs: ['holds'], keys: ['holds'], problems: (f) => f === 'holds' },
  { inputs: ['route'], keys: ['route'], problems: () => false },
  { inputs: ['remarks'], keys: ['remarks'], problems: () => false },
  { inputs: ['crew'], keys: ['crew'], problems: () => false },
];

/** Parts of an entry the form fills in itself; the rest is carried in `base`. */
const FORM_KEYS = [
  'kind',
  'date',
  'flightNumber',
  'marketingCarrier',
  'airframeId',
  'from',
  'to',
  'out',
  'off',
  'on',
  'in',
  'seat',
  'pilotFlying',
  'durations',
  'dayTakeoffs',
  'nightTakeoffs',
  'landings',
  'approaches',
  'events',
  'holds',
  'route',
  'remarks',
  'crew',
] as const satisfies readonly (keyof Entry)[];

/**
 * The form for editing an entry of My logbook. Opened and saved untouched, it gives back the
 * entry as stored. Durations and landings are typed in only where the stored value differs
 * from what the form would work out, so that changing the times or airports still updates
 * the rest; durations the form does not show (dual, solo, simulator) are carried as they are.
 * The total is the exception: where block times exist it follows them, and the form says so
 * when that changes it.
 */
export function formFromEntry(
  entry: Entry,
  ctx: FormContext,
  defaults: { clockMode: ClockMode },
): FormState {
  const frame = entry.airframeId
    ? ctx.logbook?.airframes.find((a) => a.id === entry.airframeId)
    : undefined;
  const people = new Map(ctx.logbook?.people.map((p) => [p.id, p]));
  const fromTz = entry.from ? ctx.airports?.(entry.from)?.tz : undefined;
  const toTz = entry.to ? ctx.airports?.(entry.to)?.tz : undefined;

  const base = structuredClone(entry) as DraftFields;
  for (const key of FORM_KEYS) delete base[key];
  // The total stands as stored unless it was worked out from block times: imported totals are
  // typed (and may be rounded), and an entry without times has nothing to work one out from.
  const carryTotal = !(entry.out && entry.in && entry.totalSource === 'block');
  if (carryTotal) base.durations = { total: entry.durations.total };

  const form: Omit<FormState, 'editing'> = {
    profile: profileFor(entry),
    base,
    date: entry.date,
    flightNumber: entry.flightNumber ?? '',
    partner: entry.marketingCarrier ?? '',
    tail: frame
      ? (valueOn(frame.registrations, entry.date) ?? frame.registrations[0]?.value ?? '')
      : '',
    typeId: '',
    from: entry.from ?? '',
    to: entry.to ?? '',
    clockMode: defaults.clockMode,
    times: clockInputsOf(entry, defaults.clockMode, { from: fromTz, to: toTz }),
    seat: entry.seat ?? '',
    pilotFlying: entry.pilotFlying === true,
    landings: null,
    approaches: entry.approaches.map((a) => ({
      type: a.type,
      runway: a.runway ?? '',
      airport: a.airport ?? '',
    })),
    events: (entry.events ?? []).map((e) => ({ ...e })),
    crew: entry.crew.map((c) => {
      const person = people.get(c.personId);
      return { name: person?.name ?? c.personId.replace(/^p:/, ''), role: c.role };
    }),
    durations: {},
    holds: entry.holds > 0 ? String(entry.holds) : '',
    route: entry.route ?? '',
    remarks: entry.remarks ?? '',
  };

  // What the form would work out with nothing typed over it.
  const blank: FormState = { ...form, editing: { entry, loaded: form } };
  const worked = evaluateForm(blank, ctx, { now: entry.updatedAt, newId: entry.id }).finished;
  const derived = worked.ok ? worked.entry : undefined;
  const hidden: Partial<Record<DurationField, number>> = {};
  const typed: FormState['durations'] = {};
  // A time that was the whole old total follows the total when that is worked out anew.
  const follows = new Set<DurationField>();
  for (const f of PROFILES[form.profile].followTotal) {
    if (f === 'seat') {
      if (entry.seat === 'PIC') follows.add('pic');
      if (entry.seat === 'SIC') follows.add('sic');
    } else if (f === 'crossCountry') {
      follows.add('crossCountry');
      follows.add('crossCountry50');
    } else follows.add(f);
  }
  const totalMoves = derived !== undefined && derived.durations.total !== entry.durations.total;
  if (carryTotal) hidden.total = entry.durations.total;
  for (const field of DURATION_FIELDS) {
    if (field === 'total') continue;
    const stored = entry.durations[field];
    if (derived ? derived.durations[field] === stored : stored === 0) continue;
    if (totalMoves && follows.has(field) && stored === entry.durations.total) continue;
    if ((TYPED_DURATIONS as readonly string[]).includes(field)) {
      typed[field as TypedDuration] = formatHM(stored);
    } else {
      hidden[field] = stored;
    }
  }
  const counts = (e: Pick<Entry, 'dayTakeoffs' | 'nightTakeoffs' | 'landings'>) => ({
    dayTakeoffs: e.dayTakeoffs,
    nightTakeoffs: e.nightTakeoffs,
    ...e.landings,
  });
  const landings = derived && same(counts(derived), counts(entry)) ? null : counts(entry);

  const filled: Omit<FormState, 'editing'> = {
    ...form,
    base: Object.keys(hidden).length > 0 ? { ...base, durations: hidden } : withoutDurations(base),
    durations: typed,
    landings,
  };
  return { ...filled, editing: { entry, loaded: filled } };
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

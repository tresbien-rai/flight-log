/**
 * The entry form's state and how it becomes a draft. Pure (no React, no DOM), so it can be
 * tested on its own; the form screen only keeps a `FormState` and shows `evaluateForm`'s result.
 * See docs/DESIGN.md §5.
 */
import {
  applyAircraftEdits,
  deviceIdOf,
  newAirframe,
  newDevice,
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
  formatMeter,
  parseMeter,
  previousMeters,
  resolveClock,
  type ClockInputs,
  type ClockMode,
  type DraftFields,
  type DraftProblem,
  type EntryDraft,
  type FinishedDraft,
  type PreviousMeters,
} from '@core/entries';
import { nameKey, parseName } from '@core/importers';
import {
  DURATION_FIELDS,
  ENTRY_MARKS,
  INSTRUCTION_LEVELS,
  valueOn,
  type Airframe,
  type Approach,
  type ApproachType,
  type CrewRole,
  type DeviceLevel,
  type DurationField,
  type Entry,
  type EntryKind,
  type EntryEvent,
  type EntryMark,
  type InstructionLevel,
  type Logbook,
  type Person,
  type Seat,
  type TrainingDevice,
} from '@core/model';
import { PROFILES, profileFor, type ProfileId } from '@core/profiles';
import { formatHM, parseDuration } from '@core/time';
import { validateEntry, type Finding } from '@core/validation';

/** Durations the pilot may type over what is worked out, on the airline form. */
export const TYPED_DURATIONS = [
  'night',
  'actualInstrument',
  'simulatedInstrument',
  'pic',
  'sic',
  'crossCountry',
] as const satisfies readonly DurationField[];

/** Durations typed on the simulator form: the session's length, then the rest. */
export const SIMULATOR_DURATIONS = [
  'simulator',
  'simulatedInstrument',
  'dualReceived',
] as const satisfies readonly DurationField[];

/** The one duration of a ground session. */
export const GROUND_DURATIONS = ['groundTraining'] as const satisfies readonly DurationField[];

/**
 * Durations typed on the GA form: the total first (typed, unless hobbs or block times give
 * it), then those that follow it or are worked out, then training.
 */
export const GA_DURATIONS = [
  'total',
  'pic',
  'sic',
  'night',
  'crossCountry',
  'actualInstrument',
  'simulatedInstrument',
  'dualReceived',
  'solo',
] as const satisfies readonly DurationField[];

/** Durations typed on the instruction form: PIC and dual given follow the total. */
export const INSTRUCTION_DURATIONS = [
  'total',
  'pic',
  'dualGiven',
  'night',
  'crossCountry',
  'actualInstrument',
  'simulatedInstrument',
] as const satisfies readonly DurationField[];

export type TypedDuration =
  | (typeof TYPED_DURATIONS)[number]
  | (typeof INSTRUCTION_DURATIONS)[number]
  | (typeof SIMULATOR_DURATIONS)[number]
  | (typeof GROUND_DURATIONS)[number]
  | (typeof GA_DURATIONS)[number];

/** The durations a profile's form shows for typing. */
export function typedDurationsFor(profile: ProfileId): readonly TypedDuration[] {
  const kind = PROFILES[profile].kind;
  if (kind === 'simulator') return SIMULATOR_DURATIONS;
  if (kind === 'ground') return GROUND_DURATIONS;
  if (profile === 'instruction') return INSTRUCTION_DURATIONS;
  return profile === 'airline' ? TYPED_DURATIONS : GA_DURATIONS;
}

/**
 * The profiles that have a form so far (DESIGN §5, step 9f): the others' entries cannot be
 * made or edited here yet.
 */
export const FORM_PROFILES: readonly ProfileId[] = [
  'airline',
  'ga',
  'instruction',
  'simulator',
  'ground',
];

/** Profiles an entry of one kind can be moved between while it is edited. */
export function switchableProfiles(profile: ProfileId): ProfileId[] {
  const kind = PROFILES[profile].kind;
  return FORM_PROFILES.filter((p) => PROFILES[p].kind === kind);
}

/**
 * The profile a new entry starts with: airline when the job on its date flies under Part 121
 * or 135, GA otherwise (DESIGN §5).
 */
export function startingProfile(employment: readonly EmploymentPeriod[], date: string): ProfileId {
  const rule = employmentOn(employment, date)?.rule;
  return rule === '121' || rule === '135' ? 'airline' : 'ga';
}

/** Whether an entry of My logbook can be opened in a form. */
export function hasForm(entry: Pick<Entry, 'kind' | 'rule' | 'durations'>): boolean {
  const profile = profileFor(entry);
  return FORM_PROFILES.includes(profile) && PROFILES[profile].kind === entry.kind;
}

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
  /** Meter readings as typed, hours and tenths (`1234.5`). */
  hobbsOut: string;
  hobbsIn: string;
  tachOut: string;
  tachIn: string;
  /** A simulator session's training device, by name. */
  device: string;
  /** For a device the book does not know yet: its level and the type it represents. */
  deviceLevel: DeviceLevel | '';
  deviceType: string;
  from: string;
  to: string;
  clockMode: ClockMode;
  times: ClockInputs;
  seat: Seat | '';
  /** PF or PM; null until the pilot says. */
  pilotFlying: boolean | null;
  /** Null: worked out from PF and the times. */
  landings: LandingCounts | null;
  approaches: ApproachRow[];
  events: EntryEvent[];
  crew: CrewRow[];
  /** On the instruction form: the levels ticked. */
  levels: InstructionLevel[];
  /** People carried, as typed; blank for none. */
  passengerCount: string;
  flagged: boolean;
  /** The event marks ticked. */
  marks: EntryMark[];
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
  /** A simulator session's training device, when the book knows it. */
  device?: TrainingDevice;
  /** A training device the book does not know yet, to add on saving. */
  newDevice?: TrainingDevice;
  /** The readings the aircraft's last flight ended on, offered as this one's out readings. */
  previous: PreviousMeters;
  newPeople: Person[];
}

/** Parts of the form a saved draft from before they existed lacks. */
const LATER_PARTS: Pick<
  FormState,
  | 'device'
  | 'deviceLevel'
  | 'deviceType'
  | 'hobbsOut'
  | 'hobbsIn'
  | 'tachOut'
  | 'tachIn'
  | 'levels'
  | 'passengerCount'
  | 'flagged'
  | 'marks'
> = {
  levels: [],
  passengerCount: '',
  flagged: false,
  marks: [],
  device: '',
  deviceLevel: '',
  deviceType: '',
  hobbsOut: '',
  hobbsIn: '',
  tachOut: '',
  tachIn: '',
};

/** A form kept in the store, with any part added since it was kept filled in. */
export function completeForm(saved: FormState): FormState {
  const done = { ...LATER_PARTS, ...saved };
  if (done.editing)
    done.editing = { ...done.editing, loaded: { ...LATER_PARTS, ...done.editing.loaded } };
  return done;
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

/** The training device called `name`, by its id or its name in any case. */
export function deviceForName(
  logbook: Logbook | undefined,
  name: string,
): TrainingDevice | undefined {
  const wanted = name.trim().toUpperCase();
  if (!wanted || !logbook) return undefined;
  const id = deviceIdOf(name);
  return (
    logbook.devices.find((d) => d.id === id) ??
    logbook.devices.find((d) => d.name.trim().toUpperCase() === wanted)
  );
}

/** Turns the form into a draft and checks it, without saving anything. */
export function evaluateForm(
  state: FormState,
  ctx: FormContext,
  ids: { now: string; newId: string },
): FormEvaluation {
  const problems: DraftProblem[] = [];
  const profile = PROFILES[state.profile];
  const kind = profile.kind;
  const isFlight = kind === 'flight';
  const from = upper(state.from);
  const to = upper(state.to);
  const fromAirport = isFlight && from ? ctx.airports?.(from) : undefined;
  const toAirport = isFlight && to ? ctx.airports?.(to) : undefined;

  const fields: DraftFields = {
    ...state.base,
    kind,
    date: state.date,
    source: state.base.source ?? { kind: 'manual' },
  };
  for (const key of formKeys(state.profile)) {
    if (key !== 'kind' && key !== 'date') delete fields[key];
  }

  let airframe: Airframe | undefined;
  let newFrame: Airframe | undefined;
  let typeChange: FormEvaluation['typeChange'];
  let currentType: string | undefined;
  let device: TrainingDevice | undefined;
  let newDev: TrainingDevice | undefined;
  let previous: PreviousMeters = {};

  if (isFlight) {
    if (from) fields.from = fromAirport?.ident ?? from;
    if (to) fields.to = toAirport?.ident ?? to;

    // An airline leg's rule and operator come from the job on the date, unless the entry
    // already has them; other flying keeps the profile's rule.
    const job = employmentOn(ctx.employment, state.date);
    if (state.profile === 'airline' && !fields.rule && job) fields.rule = job.rule;
    if (state.profile === 'airline' && !fields.operatorId && job) {
      fields.operatorId = job.airline;
    }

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
    airframe = airframeForTail(ctx.logbook, tail, state.date);
    currentType = airframe ? valueOn(airframe.configurations, state.date) : undefined;
    if (airframe) {
      fields.airframeId = airframe.id;
      if (state.typeId && state.typeId !== currentType) {
        const change = typeChangeOn(airframe, state.date, state.typeId);
        if (change) typeChange = { ...change, airframeId: airframe.id };
      }
    } else if (tail) {
      if (!state.typeId) {
        problems.push({
          field: 'typeId',
          message: `${tail} is new: choose its type.`,
          needs: `type of ${tail}`,
        });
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

    // Hobbs and tach. A blank out reading takes the one the aircraft's last flight ended on.
    previous = previousMeters(
      ctx.logbook?.entries ?? [],
      fields.airframeId,
      state.date,
      state.editing?.entry.id ?? fields.id,
    );
    const meters = [
      ['hobbsOut', state.hobbsOut, previous.hobbsIn],
      ['hobbsIn', state.hobbsIn, undefined],
      ['tachOut', state.tachOut, previous.tachIn],
      ['tachIn', state.tachIn, undefined],
    ] as const;
    for (const [key, text] of meters) {
      const reading = parseMeter(text);
      if (reading === null) {
        problems.push({ field: key, message: 'Type the reading in hours and tenths, as 1234.5.' });
      } else if (reading !== undefined) fields[key] = reading;
    }
    for (const [key, , offered] of meters) {
      const pair = key === 'hobbsOut' ? 'hobbsIn' : 'tachIn';
      if (offered !== undefined && fields[key] === undefined && fields[pair] !== undefined) {
        fields[key] = offered;
      }
    }

    if (state.seat) fields.seat = state.seat;
    if (profile.fields.pilotFlying !== 'hidden' && state.pilotFlying !== null) {
      fields.pilotFlying = state.pilotFlying;
    }
  } else if (kind === 'simulator') {
    // The training device: one the book knows, or a new one with its level.
    const name = state.device.trim();
    device = deviceForName(ctx.logbook, name);
    if (device) fields.deviceId = device.id;
    else if (name) {
      if (!state.deviceLevel) {
        problems.push({
          field: 'deviceLevel',
          message: `${name} is new: choose its level.`,
          needs: `level of ${name}`,
        });
      } else {
        newDev = newDevice(name, state.deviceLevel, state.deviceType || undefined);
        fields.deviceId = newDev.id;
      }
    }
  }

  // Typed durations, over those the form does not show (kept from an edited entry).
  const durations: Partial<Record<DurationField, number>> = { ...state.base.durations };
  for (const field of typedDurationsFor(state.profile)) {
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

  if (isFlight && state.landings) {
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

  // Approaches, go-arounds, holds. A flight's approach is at the arrival airport unless
  // another is typed; a simulator's only where one is typed. A ground session has none.
  const fills = new Set<keyof Entry>(formKeys(state.profile));
  const approaches: Approach[] = [];
  const rows = fills.has('approaches') ? state.approaches : [];
  rows.forEach((row, i) => {
    const runway = runwayOf(row.runway);
    if (runway === null) {
      problems.push({ field: `approach-${i}`, message: 'A runway is 1 to 36 with L, C or R.' });
    }
    const approach: Approach = { type: row.type };
    if (runway) approach.runway = runway;
    const airport = upper(row.airport) || (isFlight ? fields.to || fields.from : undefined);
    if (airport) approach.airport = airport;
    approaches.push(approach);
  });
  if (fills.has('approaches')) fields.approaches = approaches;
  if (isFlight && state.events.length > 0) {
    fields.events = state.events.map((e) => {
      const reason = e.reason?.trim();
      return reason ? { kind: e.kind, reason } : { kind: e.kind };
    });
  }
  if (fills.has('holds') && state.holds.trim() !== '') {
    const holds = Number(state.holds);
    if (!Number.isInteger(holds) || holds < 0) {
      problems.push({ field: 'holds', message: 'Holds is a whole number.' });
    } else fields.holds = holds;
  }
  if (isFlight && state.route.trim()) fields.route = state.route.trim();
  if (fills.has('instructionLevels')) {
    const levels = INSTRUCTION_LEVELS.filter((l) => state.levels.includes(l));
    if (levels.length > 0) fields.instructionLevels = levels;
  }
  if (fills.has('passengerCount') && state.passengerCount.trim() !== '') {
    const count = Number(state.passengerCount);
    if (!Number.isInteger(count) || count < 0) {
      problems.push({ field: 'passengerCount', message: 'Passengers is a whole number.' });
    } else if (count > 0) fields.passengerCount = count;
  }
  if (fills.has('flagged') && state.flagged) fields.flagged = true;
  if (fills.has('marks')) {
    const marks = ENTRY_MARKS.filter((m) => state.marks.includes(m));
    if (marks.length > 0) fields.marks = marks;
  }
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
    const carried = state.base.durations?.total !== undefined && !state.durations.total?.trim();
    if (
      timesTouched &&
      carried &&
      fields.out &&
      fields.in &&
      fields.durations?.total !== undefined
    ) {
      const { total, ...rest } = fields.durations;
      void total;
      fields.durations = rest;
      delete fields.totalSource;
    }
    for (const part of KEPT) {
      if (!part.keys.every((key) => fills.has(key))) continue;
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
      if (part.keys.includes('deviceId')) newDev = undefined;
      if (part.keys.includes('crew')) newPeople.length = 0;
    }
  }

  const draft: EntryDraft = { profile: state.profile, fields };
  const finished = finishDraft(draft, {
    airports: ctx.airports,
    now: ids.now,
    newId: ids.newId,
    ...(state.editing ? { stored: state.editing.entry } : {}),
  });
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
      !typeChange &&
      !newDev;
  }
  if (state.profile === 'instruction' && finished.ok && finished.entry.durations.dualGiven <= 0) {
    problems.push({
      field: 'dualGiven',
      message: 'An instruction flight has dual given: type it, or take the flight to GA.',
    });
  }
  // A new tail or device without its type or level is already said; not "missing" as well.
  const saidAlready = (field: string) =>
    (field === 'airframeId' && problems.some((p) => p.field === 'typeId')) ||
    (field === 'deviceId' && problems.some((p) => p.field === 'deviceLevel'));
  const all = [
    ...problems,
    ...(finished.ok ? [] : finished.problems.filter((p) => !saidAlready(p.field))),
  ];
  const findings =
    finished.ok && all.length === 0
      ? checkEntry(finished.entry, ctx, { newFrame, typeChange, newDevice: newDev, newPeople })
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
    previous,
    newPeople,
  };
  if (airframe) evaluation.airframe = airframe;
  if (newFrame) evaluation.newAirframe = newFrame;
  if (typeChange) evaluation.typeChange = typeChange;
  if (currentType) evaluation.currentType = currentType;
  if (device) evaluation.device = device;
  if (newDev) evaluation.newDevice = newDev;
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
  {
    // The out readings may come from the aircraft's last flight, so they follow the tail too.
    inputs: ['hobbsOut', 'hobbsIn', 'tail', 'date'],
    keys: ['hobbsOut', 'hobbsIn'],
    problems: (f) => f === 'hobbsOut' || f === 'hobbsIn',
  },
  {
    inputs: ['tachOut', 'tachIn', 'tail', 'date'],
    keys: ['tachOut', 'tachIn'],
    problems: (f) => f === 'tachOut' || f === 'tachIn',
  },
  {
    inputs: ['device', 'deviceLevel', 'deviceType'],
    keys: ['deviceId'],
    problems: (f) => f === 'deviceLevel',
  },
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
  { inputs: ['levels'], keys: ['instructionLevels'], problems: () => false },
  {
    inputs: ['passengerCount'],
    keys: ['passengerCount'],
    problems: (f) => f === 'passengerCount',
  },
  { inputs: ['flagged'], keys: ['flagged'], problems: () => false },
  { inputs: ['marks'], keys: ['marks'], problems: () => false },
];

/** Parts of an entry the airline form fills in itself; the rest is carried in `base`. */
const FLIGHT_KEYS = [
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
  'passengerCount',
  'flagged',
  'marks',
] as const satisfies readonly (keyof Entry)[];

/**
 * Parts of an entry the simulator form fills in itself. Anything else an imported session
 * carries (airports, landings in a full flight simulator, PIC) is kept as it is.
 */
const SIMULATOR_KEYS = [
  'kind',
  'date',
  'deviceId',
  'durations',
  'approaches',
  'holds',
  'remarks',
  'crew',
  'flagged',
  'marks',
] as const satisfies readonly (keyof Entry)[];

/** Parts of an entry the ground form fills in: anything else an import gave is kept. */
const GROUND_KEYS = [
  'kind',
  'date',
  'durations',
  'remarks',
  'crew',
  'flagged',
] as const satisfies readonly (keyof Entry)[];

/** The GA form adds hobbs and tach readings to the flight's parts. */
const GA_KEYS = [
  ...FLIGHT_KEYS,
  'hobbsOut',
  'hobbsIn',
  'tachOut',
  'tachIn',
] as const satisfies readonly (keyof Entry)[];

/** The instruction form adds the levels of instruction to the GA form's parts. */
const INSTRUCTION_KEYS = [
  ...GA_KEYS,
  'instructionLevels',
] as const satisfies readonly (keyof Entry)[];

/** Parts of an entry the form for this profile fills in; the rest is carried in `base`. */
function formKeys(profile: ProfileId): readonly (keyof Entry)[] {
  const kind: EntryKind = PROFILES[profile].kind;
  if (kind === 'simulator') return SIMULATOR_KEYS;
  if (kind === 'ground') return GROUND_KEYS;
  if (profile === 'instruction') return INSTRUCTION_KEYS;
  return profile === 'airline' ? FLIGHT_KEYS : GA_KEYS;
}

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

  const profile = profileFor(entry);
  const isFlight = entry.kind === 'flight';
  const base = structuredClone(entry) as DraftFields;
  for (const key of formKeys(profile)) delete base[key];
  // On the airline form the total is not typed: it stands as stored unless it was worked out
  // from block times. Imported totals are typed (and may be rounded), and an entry without
  // times has nothing to work one out from. The GA form shows the total, so it is typed there
  // instead, where it differs from what hobbs or block times give.
  const typesTotal = typedDurationsFor(profile).includes('total');
  const carryTotal = !typesTotal && !(entry.out && entry.in && entry.totalSource === 'block');
  if (carryTotal) base.durations = { total: entry.durations.total };
  const meter = (tenths: number | undefined) => (tenths === undefined ? '' : formatMeter(tenths));

  const device = entry.deviceId
    ? ctx.logbook?.devices.find((d) => d.id === entry.deviceId)
    : undefined;
  const form: Omit<FormState, 'editing'> = {
    profile,
    base,
    date: entry.date,
    flightNumber: entry.flightNumber ?? '',
    partner: entry.marketingCarrier ?? '',
    tail: frame
      ? (valueOn(frame.registrations, entry.date) ?? frame.registrations[0]?.value ?? '')
      : '',
    typeId: '',
    hobbsOut: meter(entry.hobbsOut),
    hobbsIn: meter(entry.hobbsIn),
    tachOut: meter(entry.tachOut),
    tachIn: meter(entry.tachIn),
    device: device?.name ?? entry.deviceId?.replace(/^dev:/, '') ?? '',
    deviceLevel: '',
    deviceType: '',
    from: isFlight ? (entry.from ?? '') : '',
    to: isFlight ? (entry.to ?? '') : '',
    clockMode: defaults.clockMode,
    times: isFlight ? clockInputsOf(entry, defaults.clockMode, { from: fromTz, to: toTz }) : {},
    seat: isFlight ? (entry.seat ?? '') : '',
    pilotFlying: (isFlight ? entry.pilotFlying : undefined) ?? null,
    landings: null,
    approaches:
      entry.kind === 'ground'
        ? []
        : entry.approaches.map((a) => ({
            type: a.type,
            runway: a.runway ?? '',
            airport: a.airport ?? '',
          })),
    events: isFlight ? (entry.events ?? []).map((e) => ({ ...e })) : [],
    crew: entry.crew.map((c) => {
      const person = people.get(c.personId);
      return { name: person?.name ?? c.personId.replace(/^p:/, ''), role: c.role };
    }),
    levels: [...(entry.instructionLevels ?? [])],
    passengerCount: entry.passengerCount ? String(entry.passengerCount) : '',
    flagged: entry.flagged === true,
    marks: [...(entry.marks ?? [])],
    durations: {},
    holds: entry.holds > 0 && entry.kind !== 'ground' ? String(entry.holds) : '',
    route: isFlight ? (entry.route ?? '') : '',
    remarks: entry.remarks ?? '',
  };

  // What the form would work out with nothing typed over it (but a total that differs from
  // what the readings give, on a form that types the total).
  const workOut = (f: Omit<FormState, 'editing'>) => {
    const worked = evaluateForm({ ...f, editing: { entry, loaded: f } }, ctx, {
      now: entry.updatedAt,
      newId: entry.id,
    }).finished;
    return worked.ok ? worked.entry : undefined;
  };
  let derived = workOut(form);
  const typed: FormState['durations'] = {};
  if (typesTotal && derived?.durations.total !== entry.durations.total) {
    typed.total = formatHM(entry.durations.total);
    form.durations = { ...typed };
    derived = workOut(form);
  }
  const hidden: Partial<Record<DurationField, number>> = {};
  // A time that was the whole old total follows the total when that is worked out anew.
  const follows = new Set<DurationField>();
  for (const f of PROFILES[profile].followTotal) {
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
    if ((typedDurationsFor(profile) as readonly string[]).includes(field)) {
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
  // A simulator form shows no landings: any the session has stay in `base`.
  const landings =
    !isFlight || (derived && same(counts(derived), counts(entry))) ? null : counts(entry);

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
    newDevice?: TrainingDevice;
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
    addedDevices: adds.newDevice ? { [adds.newDevice.id]: adds.newDevice } : {},
  });
  const book: Logbook = { ...withAircraft, people: [...withAircraft.people, ...adds.newPeople] };
  return validateEntry(entry, book, { airports: ctx.airports, disabled: COVERED_BY_DRAFT });
}

/** The aircraft of the latest flight on or before `date` that takes this profile. */
function lastFlown(
  logbook: Logbook | undefined,
  profiles: readonly ProfileId[],
  date: string,
): string | undefined {
  let last: Entry | undefined;
  for (const e of logbook?.entries ?? []) {
    if (e.kind !== 'flight' || !e.airframeId || e.deletedAt !== undefined || e.date > date)
      continue;
    if (!profiles.includes(profileFor(e))) continue;
    if (!last || `${e.date} ${e.out ?? ''}` > `${last.date} ${last.out ?? ''}`) last = e;
  }
  return last?.airframeId;
}

/** A form for a draft: blank, from Next leg or Return trip, or (later) an entry being edited. */
export function formFromDraft(
  draft: EntryDraft,
  ctx: FormContext,
  defaults: { clockMode: ClockMode },
): FormState {
  const f = draft.fields;
  const date = f.date ?? '';
  // A new GA or instruction flight starts in the aircraft last flown GA or instructing
  // (DESIGN §5).
  const light: readonly ProfileId[] = ['ga', 'instruction'];
  const airframeId =
    f.airframeId ??
    (light.includes(draft.profile) ? lastFlown(ctx.logbook, light, date) : undefined);
  const frame = airframeId ? ctx.logbook?.airframes.find((a) => a.id === airframeId) : undefined;
  const device = f.deviceId ? ctx.logbook?.devices.find((d) => d.id === f.deviceId) : undefined;
  const people = new Map(ctx.logbook?.people.map((p) => [p.id, p]));
  const isFlight = PROFILES[draft.profile].kind === 'flight';
  const job = isFlight ? employmentOn(ctx.employment, date) : undefined;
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
    hobbsOut: '',
    hobbsIn: '',
    tachOut: '',
    tachIn: '',
    device: device?.name ?? '',
    deviceLevel: '',
    deviceType: '',
    from: f.from ?? '',
    to: f.to ?? '',
    clockMode: defaults.clockMode,
    times: {},
    seat: isFlight ? (f.seat ?? job?.seat ?? '') : '',
    pilotFlying: null,
    landings: null,
    approaches: [],
    events: [],
    crew: (f.crew ?? []).map((c) => {
      const person = people.get(c.personId);
      return { name: person?.name ?? c.personId.replace(/^p:/, ''), role: c.role };
    }),
    levels: [...(f.instructionLevels ?? [])],
    passengerCount: '',
    flagged: false,
    marks: [],
    durations: {},
    holds: '',
    route: '',
    remarks: '',
  };
}

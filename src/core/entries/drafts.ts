/**
 * Drafts: an entry while it is being made. Every way of making an entry (the form, Next leg,
 * Return trip, later a schedule or voice) produces a draft, and `finishDraft` turns it into an
 * entry the same way every time. See docs/DESIGN.md §5 and §10.
 *
 * A draft holds what the pilot has typed or accepted. Whatever it leaves out is worked out
 * from the profile, the times and the airports: the total from block times, night time, the
 * PF takeoff and landing, PIC or SIC and cross-country from the total. A value present in the
 * draft is never overwritten, so typing a night time, or a landing count for pattern work,
 * keeps it.
 */
import type { EmploymentPeriod } from '../airlines';
import type { AirportLookup } from '../airports';
import {
  zeroDurations,
  type DurationField,
  type Durations,
  type Entry,
  type Landings,
} from '../model';
import { PROFILES, profileFor, type ProfileId } from '../profiles';
import { formatHM, localDateOf, minutesBetween } from '../time';
import {
  blockMinutes,
  hobbsMinutes,
  isOver50Nm,
  nightMinutes,
  nightTakeoffLanding,
  pilotFlyingCounts,
} from './derive';

export type DraftFields = Partial<Omit<Entry, 'durations' | 'landings'>> & {
  durations?: Partial<Durations>;
  landings?: Partial<Landings>;
};

export interface EntryDraft {
  profile: ProfileId;
  fields: DraftFields;
}

/** Something that stops a draft from being saved, tied to the part of the form it is about. */
export interface DraftProblem {
  field: string;
  message: string;
  /**
   * Set when something is simply not filled in yet, rather than wrong: what is needed, to
   * list with others ("arrival airport").
   */
  needs?: string;
}

export type FinishedDraft =
  | {
      ok: true;
      entry: Entry;
      /** What was worked out rather than typed, for the form to mark as such. */
      derived: string[];
      /** Things worth a look that do not stop saving. */
      notes: DraftProblem[];
    }
  | { ok: false; problems: DraftProblem[]; notes: DraftProblem[] };

export interface DraftContext {
  airports?: AirportLookup;
  /** UTC ISO instant. */
  now: string;
  /** The id a new entry gets. Ignored when the draft already has one. */
  newId: string;
  /**
   * The entry as stored, when the draft edits one. An airline leg stored without an arrival
   * airport or PF/PM (some imports) is not made to supply them.
   */
  stored?: Entry;
}

/** A blank draft for a kind of flying, with the employer's defaults on its date. */
export function newDraft(
  profile: ProfileId,
  date: string,
  employment?: EmploymentPeriod,
): EntryDraft {
  const p = PROFILES[profile];
  const fields: DraftFields = { kind: p.kind, date, source: { kind: 'manual' } };
  const useEmployer = employment && profile === 'airline';
  const rule = useEmployer ? employment.rule : p.rule;
  if (rule) fields.rule = rule;
  const seat = (useEmployer ? employment.seat : undefined) ?? p.seat;
  if (seat) fields.seat = seat;
  if (useEmployer) fields.operatorId = employment.airline;
  return { profile, fields };
}

/** Entries are plain JSON, so a JSON copy is a full copy. */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** What carries from one leg to the next: aircraft, crew, seat, rule, operator, partner. */
function carried(previous: Entry): DraftFields {
  const fields: DraftFields = {
    kind: previous.kind,
    rule: previous.rule,
    date: previous.date,
    source: { kind: 'manual' },
    crew: previous.crew.map((c) => ({ ...c })),
  };
  // An instructor's next flight is usually with the same student, towards the same rating.
  if (previous.instructionLevels) fields.instructionLevels = [...previous.instructionLevels];
  for (const key of ['airframeId', 'deviceId', 'seat', 'operatorId', 'marketingCarrier'] as const) {
    if (previous[key] !== undefined) (fields as Record<string, unknown>)[key] = previous[key];
  }
  return fields;
}

/** The next leg: from where the last one landed, same aircraft and crew. */
export function nextLeg(previous: Entry): EntryDraft {
  const fields = carried(previous);
  const from = previous.to ?? previous.from;
  if (from) fields.from = from;
  return { profile: profileFor(previous), fields };
}

/** The leg back: the last one's airports reversed, same aircraft and crew. */
export function returnTrip(previous: Entry): EntryDraft {
  const fields = carried(previous);
  const from = previous.to ?? previous.from;
  if (from) fields.from = from;
  if (previous.from) fields.to = previous.from;
  return { profile: profileFor(previous), fields };
}

/** A draft that edits an existing entry: everything in it counts as typed. */
export function draftFromEntry(entry: Entry): EntryDraft {
  return { profile: profileFor(entry), fields: clone(entry) };
}

const CLOCK_ORDER = ['out', 'off', 'on', 'in'] as const;
const CLOCK_NAMES = { out: 'Out', off: 'Off', on: 'On', in: 'In' } as const;

const PART_NAMES = {
  night: 'Night',
  pic: 'PIC',
  sic: 'SIC',
  crossCountry: 'Cross-country',
  actualInstrument: 'Actual instrument',
} as const;

const missing = (field: string, needs: string): DraftProblem => ({
  field,
  message: `Still needed: ${needs}.`,
  needs,
});

/** Turns a draft into an entry, working out what it leaves out, or says what is missing. */
export function finishDraft(draft: EntryDraft, ctx: DraftContext): FinishedDraft {
  const profile = PROFILES[draft.profile];
  const f = draft.fields;
  const problems: DraftProblem[] = [];
  const notes: DraftProblem[] = [];
  const derived: string[] = [];
  const kind = f.kind ?? profile.kind;
  const isFlight = kind === 'flight';

  const from = f.from ? ctx.airports?.(f.from) : undefined;
  const to = f.to ? ctx.airports?.(f.to) : from;
  if (isFlight && ctx.airports) {
    if (f.from && !from)
      notes.push({ field: 'from', message: `${f.from} is not a known airport.` });
    if (f.to && !ctx.airports(f.to)) {
      notes.push({ field: 'to', message: `${f.to} is not a known airport.` });
    }
  }

  // Clock times in order.
  const clock = { out: f.out, off: f.off, on: f.on, in: f.in };
  let last: { name: string; at: string } | undefined;
  for (const key of CLOCK_ORDER) {
    const at = clock[key];
    if (!at) continue;
    if (last && minutesBetween(last.at, at) < 0) {
      problems.push({ field: key, message: `${CLOCK_NAMES[key]} is before ${last.name}.` });
    }
    last = { name: CLOCK_NAMES[key], at };
  }

  // The date: the local date at the departure airport when out and the airport are known.
  let date = f.date;
  const start = f.out ?? f.off;
  if (start && from) {
    const local = localDateOf(start, from.tz);
    if (local !== date) derived.push('date');
    date = local;
  }
  if (!date) problems.push(missing('date', 'date'));

  const rule = f.rule ?? profile.rule;
  if (isFlight && !rule)
    problems.push({ field: 'rule', message: 'The operating rule is missing.' });

  if (isFlight && !f.airframeId) {
    problems.push(missing('airframeId', 'aircraft'));
  }
  if (kind === 'simulator' && !f.deviceId) {
    problems.push(missing('deviceId', 'simulator'));
  }
  if (isFlight && !f.from) problems.push(missing('from', 'departure airport'));
  if (isFlight && profile.legComplete) {
    if (!f.to && !(ctx.stored && !ctx.stored.to)) problems.push(missing('to', 'arrival airport'));
  }

  // Durations: typed ones stay; the rest are worked out.
  const typed = f.durations ?? {};
  const durations: Durations = { ...zeroDurations(), ...typed };
  let totalSource = f.totalSource ?? 'typed';
  const block = blockMinutes(clock);
  const hobbs = hobbsMinutes(f.hobbsOut, f.hobbsIn);
  // Block times come first where the profile takes its total from them (airline); otherwise
  // the hobbs meter does (GA), and block times only where there is no hobbs.
  const hobbsFirst = profile.totalFrom !== 'block';
  if (isFlight && typed.total === undefined) {
    if (block !== undefined && !(hobbsFirst && hobbs !== undefined)) {
      durations.total = block;
      totalSource = 'block';
      derived.push('total');
    } else if (hobbs !== undefined) {
      durations.total = hobbs;
      totalSource = 'hobbs';
      derived.push('total');
    }
  } else if (isFlight && typed.total !== undefined) {
    // A typed total cannot disagree with the hobbs meter (DESIGN §4.2), unless the entry says
    // its total was typed (an imported entry being edited).
    if (hobbs !== undefined && hobbs !== typed.total && f.totalSource !== 'typed') {
      problems.push({
        field: 'total',
        message: `The total (${formatHM(typed.total)}) differs from the hobbs readings (${formatHM(hobbs)}).`,
      });
    }
    if (hobbs !== undefined && hobbs === typed.total && block !== typed.total) {
      totalSource = 'hobbs';
    }
    // A profile that takes its total from block times refuses a typed one that differs,
    // unless the entry says its total was typed (an imported entry being edited).
    if (
      block !== undefined &&
      block !== typed.total &&
      profile.totalFrom === 'block' &&
      f.totalSource !== 'typed'
    ) {
      problems.push({
        field: 'total',
        message: `The total (${formatHM(typed.total)}) differs from the block times (${formatHM(block)}).`,
      });
    }
    if (block !== undefined && block === typed.total) totalSource = 'block';
  }
  if (!isFlight) durations.total = typed.total ?? 0;
  if (isFlight && durations.total <= 0) {
    // Where the total comes from block times, those are what is missing.
    if (profile.totalFrom === 'block' && typed.total === undefined && !(f.out && f.in)) {
      const [field, needs] = f.out
        ? ['in', 'In time']
        : f.in
          ? ['out', 'Out time']
          : ['out', 'Out and In times'];
      problems.push(missing(field!, needs!));
    } else problems.push(missing('total', 'total time'));
  }
  if (kind === 'simulator' && durations.simulator <= 0) {
    problems.push(missing('simulator', 'session length'));
  }
  if (kind === 'ground' && durations.groundTraining <= 0) {
    problems.push(missing('groundTraining', 'session length'));
  }

  // A new draft gets the profile's seat in `newDraft`; an edited entry keeps what it had.
  const seat = f.seat;
  const fill = (field: DurationField, minutes: number) => {
    if (typed[field] !== undefined) return;
    durations[field] = minutes;
    if (minutes > 0) derived.push(field);
  };
  if (isFlight) {
    for (const follow of profile.followTotal) {
      if (follow === 'seat') {
        if (seat === 'PIC') fill('pic', durations.total);
        if (seat === 'SIC') fill('sic', durations.total);
      } else if (follow === 'crossCountry') {
        const elsewhere = f.to !== undefined && f.from !== undefined && f.to !== f.from;
        fill('crossCountry', elsewhere ? durations.total : 0);
        if (from && to)
          fill('crossCountry50', elsewhere && isOver50Nm(from, to) ? durations.total : 0);
      } else {
        fill(follow, durations.total);
      }
    }
    if (profile.deriveNight && typed.night === undefined && from && to) {
      const night = nightMinutes(clock, from, to);
      if (night !== undefined) fill('night', Math.min(night, durations.total));
    }
  }
  for (const field of ['night', 'pic', 'sic', 'crossCountry', 'actualInstrument'] as const) {
    if (isFlight && durations[field] > durations.total) {
      problems.push({ field, message: `${PART_NAMES[field]} is more than the total time.` });
    }
  }

  if (
    isFlight &&
    profile.legComplete &&
    f.pilotFlying === undefined &&
    !(ctx.stored && ctx.stored.pilotFlying === undefined)
  ) {
    problems.push(missing('pilotFlying', 'PF or PM'));
  }

  // Takeoffs and landings: typed counts stay; a PF leg gets one of each.
  const landingsTyped =
    f.dayTakeoffs !== undefined || f.nightTakeoffs !== undefined || f.landings !== undefined;
  let counts = {
    dayTakeoffs: f.dayTakeoffs ?? 0,
    nightTakeoffs: f.nightTakeoffs ?? 0,
    landings: {
      dayFullStop: 0,
      nightFullStop: 0,
      dayTouchAndGo: 0,
      nightTouchAndGo: 0,
      ...f.landings,
    },
  };
  if (!landingsTyped && isFlight && profile.pilotFlyingSetsLandings && f.pilotFlying) {
    const night = from && to ? nightTakeoffLanding(clock, from, to) : undefined;
    if (night) {
      counts = pilotFlyingCounts(night);
      derived.push('takeoffsLandings');
    } else if (f.from) {
      // Without a departure airport that is already the problem to fix first.
      const known = Boolean(from && to);
      problems.push({
        field: 'takeoffsLandings',
        message: known
          ? 'Without times, say whether the takeoff and landing were by day or night.'
          : 'Without a known airport, say whether the takeoff and landing were by day or night.',
      });
    }
  }

  const events = f.events?.map((e) => ({ ...e }));
  const goArounds = events ? events.length : (f.goArounds ?? 0);

  if (problems.length > 0) return { ok: false, problems, notes };

  const entry: Entry = {
    approaches: [],
    holds: 0,
    crew: [],
    custom: {},
    acknowledged: [],
    source: { kind: 'manual' },
    ...clone(f),
    id: f.id ?? ctx.newId,
    kind,
    date: date as string,
    rule: rule ?? 'other',
    totalSource,
    durations,
    dayTakeoffs: counts.dayTakeoffs,
    nightTakeoffs: counts.nightTakeoffs,
    landings: counts.landings,
    goArounds,
    createdAt: f.createdAt ?? ctx.now,
    updatedAt: ctx.now,
  };
  if (events) entry.events = events;
  if (seat && isFlight) entry.seat = seat;
  return { ok: true, entry, derived, notes };
}

/**
 * Canonical logbook model. See docs/DESIGN.md §4.
 *
 * Conventions:
 * - Durations are integer minutes.
 * - Instants are UTC ISO strings (`2025-06-22T17:31Z`); dates are `YYYY-MM-DD`.
 * - `undefined` means "not recorded"; `0` means "recorded as none".
 */

export type EntryKind = 'flight' | 'simulator' | 'ground';

export type OperatingRule = '91' | '121' | '135' | 'other';

export type Seat = 'PIC' | 'SIC';

/** Where an entry's total time came from. Block and hobbs totals are derived, never typed. */
export type TotalSource = 'block' | 'hobbs' | 'typed';

export const DURATION_FIELDS = [
  'total',
  'pic',
  'sic',
  'solo',
  'night',
  'crossCountry',
  'crossCountry50',
  'actualInstrument',
  'simulatedInstrument',
  'dualReceived',
  'dualGiven',
  'simulator',
  'groundTraining',
] as const;

export type DurationField = (typeof DURATION_FIELDS)[number];

/** Minutes per duration field. */
export type Durations = Record<DurationField, number>;

export const APPROACH_TYPES = [
  'ILS',
  'LOC',
  'LOC-BC',
  'LDA',
  'SDF',
  'RNAV-GPS',
  'RNAV-RNP',
  'GLS',
  'VOR',
  'NDB',
  'TACAN',
  'PAR',
  'ASR',
  'VISUAL',
  'OTHER',
] as const;

export type ApproachType = (typeof APPROACH_TYPES)[number];

export interface Approach {
  type: ApproachType;
  /** Two digits plus optional L/C/R, e.g. `06`, `24R`. Absent for circling-only procedures. */
  runway?: string;
  airport?: string;
  circleToLand?: boolean;
  missed?: boolean;
  /** Anything from the source that is not captured above, e.g. the chart title. */
  note?: string;
}

export type CrewRole =
  | 'PIC'
  | 'SIC'
  | 'instructor'
  | 'student'
  | 'examiner'
  | 'observer'
  | 'passenger'
  /** A flight attendant. Shown only when the profile switches cabin crew on. */
  | 'cabin'
  | 'other';

/**
 * What instruction given was towards: a private pilot, instrument or commercial student.
 * Single- or multi-engine, land or sea comes from the aircraft's type (DESIGN §5, "Fields").
 */
export const INSTRUCTION_LEVELS = ['private', 'instrument', 'commercial'] as const;
export type InstructionLevel = (typeof INSTRUCTION_LEVELS)[number];
export const INSTRUCTION_LEVEL_NAMES: Record<InstructionLevel, string> = {
  private: 'Private',
  instrument: 'Instrument',
  commercial: 'Commercial',
};

/**
 * Events an entry can be marked with, for finding them again and, later, for currency
 * (DESIGN §5, "Fields"). `pic-check` is the pilot-in-command proficiency check of 14 CFR 61.58.
 */
export const ENTRY_MARKS = ['flight-review', 'ipc', 'checkride', 'pic-check'] as const;
export type EntryMark = (typeof ENTRY_MARKS)[number];
export const ENTRY_MARK_NAMES: Record<EntryMark, string> = {
  'flight-review': 'Flight review',
  ipc: 'Instrument proficiency check',
  checkride: 'Checkride',
  'pic-check': 'PIC proficiency check (61.58)',
};

export interface CrewMember {
  personId: string;
  role: CrewRole;
}

export type CustomValue = number | boolean | string;

/** Something that happened on a flight that other apps leave to the remarks. */
export type EntryEventKind = 'go-around' | 'missed-approach';

export interface EntryEvent {
  kind: EntryEventKind;
  /** A few words from the pilot, e.g. "unstable below 1000 ft". */
  reason?: string;
}

export interface Landings {
  dayFullStop: number;
  nightFullStop: number;
  dayTouchAndGo: number;
  nightTouchAndGo: number;
}

export interface Entry {
  id: string;
  kind: EntryKind;

  /** Local date at the departure airport. */
  date: string;
  out?: string;
  off?: string;
  on?: string;
  in?: string;
  scheduledOut?: string;
  scheduledIn?: string;

  /** Meter readings in tenths of an hour, e.g. 1234.5 h is stored as 12345. */
  hobbsOut?: number;
  hobbsIn?: number;
  tachOut?: number;
  tachIn?: number;
  totalSource: TotalSource;

  rule: OperatingRule;
  operatorId?: string;
  /**
   * The operating flight number as filed (`SKW5123`), or, in imported entries not yet
   * converted, the number as the source had it (`DL5123`). See `src/core/airlines`.
   */
  flightNumber?: string;
  /** For a regional flight sold under a partner's code: that partner's IATA code (`DL`). */
  marketingCarrier?: string;

  from?: string;
  /** Absent on a local flight that returned to `from`. */
  to?: string;
  route?: string;

  /** An airframe for flights, a training device for simulator sessions, absent for ground. */
  airframeId?: string;
  deviceId?: string;
  /** Rare: overrides the type the airframe had on this date. */
  typeOverride?: string;

  seat?: Seat;
  pilotFlying?: boolean;

  durations: Durations;

  dayTakeoffs: number;
  nightTakeoffs: number;
  landings: Landings;
  approaches: Approach[];
  holds: number;
  /** A count. Entries made in this app also keep each one in `events`, and the two agree. */
  goArounds: number;
  /** Go-arounds and missed approaches with their reasons. Absent on imported entries. */
  events?: EntryEvent[];

  crew: CrewMember[];
  /**
   * On a flight with dual given: the levels it was towards, in `INSTRUCTION_LEVELS` order.
   * Absent when none is ticked.
   */
  instructionLevels?: InstructionLevel[];
  /** People carried who are not crew. Absent when none. */
  passengerCount?: number;
  /** A flight of note, to find again quickly. Absent when not flagged. */
  flagged?: true;
  /** Events this entry records, in `ENTRY_MARKS` order. Absent when none. */
  marks?: EntryMark[];
  /** Keyed by custom field id. */
  custom: Record<string, CustomValue>;
  remarks?: string;

  source: { kind: 'manual' | 'import' | 'schedule' | 'voice'; batchId?: string };
  /** Ids of validation findings the pilot has accepted. */
  acknowledged: string[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  /**
   * On an entry typed in this app: the imported entry for the same flight, from an export made
   * while logging in parallel. That one is left out of My logbook, so the flight counts once
   * (DESIGN §5, "Switching over").
   */
  linkedImportId?: string;
}

export function zeroDurations(): Durations {
  return Object.fromEntries(DURATION_FIELDS.map((f) => [f, 0])) as Durations;
}

export function totalLandings(l: Landings): number {
  return l.dayFullStop + l.nightFullStop + l.dayTouchAndGo + l.nightTouchAndGo;
}

export function nightLandings(l: Landings): number {
  return l.nightFullStop + l.nightTouchAndGo;
}

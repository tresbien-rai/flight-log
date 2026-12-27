/**
 * Entry profiles: which parts of the entry form a kind of flying shows, what it fills in,
 * and what it works out. Data, not code, so another kind of flying is another profile.
 * See docs/DESIGN.md §5.
 */
import type { DurationField, EntryKind, OperatingRule, Seat, TotalSource } from '../model';

export const PROFILE_IDS = ['airline', 'ga', 'instruction', 'simulator', 'ground'] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

/** Parts of the entry form a profile can show or hide. */
export const FORM_FIELDS = [
  'flightNumber',
  'blockTimes',
  'scheduledTimes',
  'hobbs',
  'tach',
  'route',
  'seat',
  'pilotFlying',
  'takeoffsLandings',
  'approaches',
  'holds',
  'goArounds',
  'crewPilots',
  'crewCabin',
  'crewInstruction',
  'passengers',
  'passengerCount',
  'marks',
  'custom',
] as const;
export type FormField = (typeof FORM_FIELDS)[number];

/**
 * - `shown`: always on the form.
 * - `optional-on` / `optional-off`: the pilot can switch it, and this is the default.
 * - `hidden`: never on the form for this profile.
 */
export type Visibility = 'shown' | 'optional-on' | 'optional-off' | 'hidden';

/** Which durations follow the total unless the pilot types another value. */
export type FollowsTotal = DurationField | 'seat';

export interface Profile {
  id: ProfileId;
  label: string;
  kind: EntryKind;
  /** The rule a new entry gets, unless the employer on its date says otherwise. */
  rule?: OperatingRule;
  /** Where the total comes from when the form has what it needs. */
  totalFrom: TotalSource;
  fields: Record<FormField, Visibility>;
  /**
   * Durations set equal to the total. `seat` means PIC or SIC by the entry's seat.
   * Cross-country is set only when the airports are more than 50 NM apart (see `derive`).
   */
  followTotal: readonly FollowsTotal[];
  /** Night time worked out from times and airports. */
  deriveNight: boolean;
  /** PF sets one takeoff and one landing by day or night. */
  pilotFlyingSetsLandings: boolean;
  /**
   * A flight must name its arrival airport and say PF or PM. Elsewhere a flight without an
   * arrival airport is a local one.
   */
  legComplete: boolean;
  /** The seat a new entry gets when the employer gives none. */
  seat?: Seat;
}

const fields = (
  overrides: Partial<Record<FormField, Visibility>>,
  rest: Visibility = 'hidden',
): Record<FormField, Visibility> =>
  Object.fromEntries(FORM_FIELDS.map((f) => [f, overrides[f] ?? rest])) as Record<
    FormField,
    Visibility
  >;

export const PROFILES: Record<ProfileId, Profile> = {
  airline: {
    id: 'airline',
    label: 'Airline',
    kind: 'flight',
    rule: '121',
    totalFrom: 'block',
    fields: fields({
      flightNumber: 'shown',
      blockTimes: 'shown',
      scheduledTimes: 'optional-off',
      route: 'optional-off',
      seat: 'shown',
      pilotFlying: 'shown',
      takeoffsLandings: 'shown',
      approaches: 'shown',
      holds: 'optional-off',
      goArounds: 'shown',
      crewPilots: 'shown',
      crewCabin: 'optional-off',
      passengerCount: 'optional-on',
      marks: 'optional-off',
      custom: 'optional-off',
    }),
    followTotal: ['seat', 'crossCountry'],
    deriveNight: true,
    pilotFlyingSetsLandings: true,
    legComplete: true,
  },
  ga: {
    id: 'ga',
    label: 'General aviation',
    kind: 'flight',
    rule: '91',
    totalFrom: 'typed',
    fields: fields({
      blockTimes: 'optional-off',
      hobbs: 'optional-off',
      tach: 'optional-off',
      route: 'optional-on',
      seat: 'optional-off',
      pilotFlying: 'hidden',
      takeoffsLandings: 'shown',
      approaches: 'shown',
      holds: 'shown',
      goArounds: 'shown',
      crewPilots: 'optional-on',
      passengers: 'optional-off',
      passengerCount: 'optional-off',
      marks: 'optional-on',
      custom: 'optional-on',
    }),
    followTotal: ['pic', 'crossCountry'],
    deriveNight: true,
    pilotFlyingSetsLandings: false,
    legComplete: false,
    seat: 'PIC',
  },
  instruction: {
    id: 'instruction',
    label: 'Instruction given',
    kind: 'flight',
    rule: '91',
    totalFrom: 'typed',
    fields: fields({
      blockTimes: 'optional-off',
      hobbs: 'optional-on',
      tach: 'optional-off',
      route: 'optional-off',
      takeoffsLandings: 'shown',
      approaches: 'shown',
      holds: 'shown',
      goArounds: 'shown',
      crewInstruction: 'shown',
      marks: 'optional-on',
      custom: 'optional-on',
    }),
    followTotal: ['pic', 'dualGiven'],
    deriveNight: true,
    pilotFlyingSetsLandings: false,
    legComplete: false,
    seat: 'PIC',
  },
  simulator: {
    id: 'simulator',
    label: 'Simulator',
    kind: 'simulator',
    totalFrom: 'typed',
    fields: fields({
      approaches: 'shown',
      holds: 'shown',
      crewInstruction: 'optional-on',
      crewPilots: 'optional-off',
      marks: 'optional-on',
      custom: 'optional-off',
    }),
    followTotal: [],
    deriveNight: false,
    pilotFlyingSetsLandings: false,
    legComplete: false,
  },
  ground: {
    id: 'ground',
    label: 'Ground training',
    kind: 'ground',
    totalFrom: 'typed',
    fields: fields({ crewInstruction: 'shown' }),
    followTotal: [],
    deriveNight: false,
    pilotFlyingSetsLandings: false,
    legComplete: false,
  },
};

/** The pilot's switches for optional parts of each profile's form. */
export type ProfileSettings = Partial<Record<ProfileId, Partial<Record<FormField, boolean>>>>;

/** Whether a part of the form is shown, by the profile and the pilot's switches. */
export function isShown(
  profile: Profile,
  field: FormField,
  settings: ProfileSettings = {},
): boolean {
  const visibility = profile.fields[field];
  if (visibility === 'shown') return true;
  if (visibility === 'hidden') return false;
  return settings[profile.id]?.[field] ?? visibility === 'optional-on';
}

/** Whether the pilot can switch this part of the form for the profile. */
export function isOptional(profile: Profile, field: FormField): boolean {
  const visibility = profile.fields[field];
  return visibility === 'optional-on' || visibility === 'optional-off';
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The pilot's switches from storage; switches for unknown profiles or fields are dropped. */
export function completeProfileSettings(stored: unknown): ProfileSettings {
  if (!isRecord(stored)) return {};
  const settings: ProfileSettings = {};
  for (const id of PROFILE_IDS) {
    const switches = stored[id];
    if (!isRecord(switches)) continue;
    const kept: Partial<Record<FormField, boolean>> = {};
    for (const field of FORM_FIELDS) {
      if (typeof switches[field] === 'boolean' && isOptional(PROFILES[id], field)) {
        kept[field] = switches[field] as boolean;
      }
    }
    if (Object.keys(kept).length > 0) settings[id] = kept;
  }
  return settings;
}

/** The profile an existing entry would be edited with. */
export function profileFor(entry: {
  kind: EntryKind;
  rule: OperatingRule;
  durations: { dualGiven: number };
}): ProfileId {
  if (entry.kind === 'simulator') return 'simulator';
  if (entry.kind === 'ground') return 'ground';
  if (entry.durations.dualGiven > 0) return 'instruction';
  return entry.rule === '121' || entry.rule === '135' ? 'airline' : 'ga';
}

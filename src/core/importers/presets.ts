/**
 * Column mappings for the user-defined fields in this pilot's exports. These describe one
 * person's logbook setup, not the file formats. They become an app setting once there is a
 * settings screen.
 */
import type { ColumnMapping, SourceId } from './types';

export const COLUMN_PRESETS: Record<SourceId, Record<string, ColumnMapping>> = {
  logten: {
    // LogTen exports custom fields without their labels. These were identified by matching
    // each column's total against ForeFlight's labelled columns (exact to the minute).
    flight_customTime1: { custom: 'dualGivenCPL', type: 'duration' },
    flight_customTime2: { custom: 'dualGivenIRA', type: 'duration' },
    flight_customTime3: { custom: 'dualGivenPPL', type: 'duration' },
    flight_customTime10: { duration: 'crossCountry50' },
    flight_paxCount: { custom: 'passengerCount', type: 'count' },
    flight_review: { custom: 'flightReview', type: 'toggle' },
    flight_instrumentProficiencyCheck: { custom: 'ipc', type: 'toggle' },
  },
  foreflight: {
    'XC (50NM)': { duration: 'crossCountry50' },
    'Part 121': { rule: '121' },
    'DG-PPL': { custom: 'dualGivenPPL', type: 'duration' },
    'DG-IRA': { custom: 'dualGivenIRA', type: 'duration' },
    'DG-CPL': { custom: 'dualGivenCPL', type: 'duration' },
    'Passenger Count': { custom: 'passengerCount', type: 'count' },
    Flag: { custom: 'flag', type: 'toggle' },
    // ForeFlight's own event columns, not the pilot's.
    'Flight Review (FAA)': { custom: 'flightReview', type: 'toggle' },
    'IPC (FAA)': { custom: 'ipc', type: 'toggle' },
    'Checkride (FAA)': { custom: 'checkride', type: 'toggle' },
    'FAA 61.58 (FAA)': { custom: 'picCheck', type: 'toggle' },
  },
};

export type CustomFieldKind = 'duration' | 'count' | 'toggle' | 'text';

/** A user-defined field: what it is called and what it holds. */
export interface CustomFieldDef {
  /** The key in `Entry.custom`. */
  id: string;
  label: string;
  /** Column heading, as the pilot's apps abbreviate it. */
  short: string;
  /** Durations are minutes; a toggle counts the entries where it is set. */
  kind: CustomFieldKind;
}

/**
 * This pilot's user-defined fields. None today: what `COLUMN_PRESETS` fills in becomes
 * built-in fields as the logbook is built (`./levels.ts`, `./builtins.ts`). Fully custom
 * fields come later (DESIGN §5, "Fields").
 */
export const CUSTOM_FIELDS: readonly CustomFieldDef[] = [];

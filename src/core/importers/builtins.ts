/**
 * The pilot's passenger count, flag and event columns as the entry's built-in fields. The
 * importers read them into `custom` under the keys `COLUMN_PRESETS` gives; building the
 * logbook moves them out. See docs/DESIGN.md §5, "Fields".
 */
import type { CustomValue, EntryMark } from '../model';
import { ENTRY_MARKS } from '../model';

/** The custom keys the presets read into, for passenger count and the flag. */
export const PASSENGER_COUNT_FIELD = 'passengerCount';
export const FLAG_FIELD = 'flag';

/** The custom key each mark is read into, as `COLUMN_PRESETS` names them. */
export const MARK_FIELDS: Record<EntryMark, string> = {
  'flight-review': 'flightReview',
  ipc: 'ipc',
  checkride: 'checkride',
  'pic-check': 'picCheck',
};

/** Short names for the messages. */
const MARK_LABELS: Record<EntryMark, string> = {
  'flight-review': 'Flight review',
  ipc: 'IPC',
  checkride: 'Checkride',
  'pic-check': '61.58 check',
};

export interface BuiltInFields {
  passengerCount?: number;
  flagged?: true;
  marks?: EntryMark[];
}

/**
 * Takes passenger count, the flag and the marks out of `custom`: the built-in fields they
 * give, the custom values left, and a message for each value that could not be read. A value
 * that cannot be read stays in `custom`, so nothing is lost.
 */
export function builtInsFromCustom(custom: Readonly<Record<string, CustomValue>>): {
  fields: BuiltInFields;
  custom: Record<string, CustomValue>;
  problems: string[];
} {
  const rest: Record<string, CustomValue> = { ...custom };
  const fields: BuiltInFields = {};
  const problems: string[] = [];

  if (PASSENGER_COUNT_FIELD in rest) {
    const value = rest[PASSENGER_COUNT_FIELD];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
      delete rest[PASSENGER_COUNT_FIELD];
      if (value > 0) fields.passengerCount = value;
    } else {
      problems.push(
        `Passenger count "${String(value)}" is not a whole number, so it is kept as it was.`,
      );
    }
  }

  const toggle = (key: string, name: string): boolean => {
    if (!(key in rest)) return false;
    const value = rest[key];
    if (typeof value !== 'boolean') {
      problems.push(`${name} "${String(value)}" is not a yes or no, so it is kept as it was.`);
      return false;
    }
    delete rest[key];
    return value;
  };

  if (toggle(FLAG_FIELD, 'Flag')) fields.flagged = true;

  const marks = ENTRY_MARKS.filter((mark) => toggle(MARK_FIELDS[mark], MARK_LABELS[mark]));
  if (marks.length > 0) fields.marks = marks;

  return { fields, custom: rest, problems };
}

/**
 * Noticing a converted airframe while logging. See docs/DESIGN.md §4.3.
 *
 * When a new entry puts a tail in a type it did not have on that date (a CRJ-700 flown after
 * its conversion to a CRJ-550), the form offers to record the conversion from that date
 * rather than silently logging the wrong type.
 */
import { valueOn, type Airframe, type Dated } from '../model';
import { withTypeFrom } from './edits';

export interface TypeChange {
  /** The type the airframe had on the date, if any. */
  before: string | undefined;
  after: string;
  /** The airframe's type history with the change recorded from the date. */
  configurations: Dated<string>[];
}

/** The conversion that logging `typeId` on `date` implies, or undefined if there is none. */
export function typeChangeOn(
  airframe: Airframe,
  date: string,
  typeId: string,
): TypeChange | undefined {
  const before = valueOn(airframe.configurations, date);
  if (before === typeId) return undefined;
  return {
    before,
    after: typeId,
    configurations: withTypeFrom(airframe.configurations, typeId, date),
  };
}

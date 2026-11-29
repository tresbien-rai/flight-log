/**
 * Airlines and the pilot's employment. See docs/DESIGN.md §5.
 *
 * Both are data: the app ships a starter list of airlines, the pilot adds or corrects
 * airlines, and the employment timeline is the pilot's own. A new entry takes its defaults
 * from the employer on its date, and flight numbers are converted by it.
 */
import type { OperatingRule, Seat } from '../model';

export interface Airline {
  /** Three-letter ICAO designator, the key: `SKW`. */
  icao: string;
  /** Two-character IATA designator: `OO`. */
  iata?: string;
  name: string;
  /**
   * For a regional airline: the IATA codes of the airlines it flies for, whose flight
   * numbers its flights are sold under (`['AA', 'DL', 'UA', 'AS']`).
   */
  partners?: string[];
}

/** One job, from its first day to its last (absent while it is the present one). */
export interface EmploymentPeriod {
  id: string;
  /** ICAO designator of the employer. */
  airline: string;
  /** `YYYY-MM-DD`, inclusive. */
  from: string;
  /** `YYYY-MM-DD`, inclusive; absent for the present job. */
  to?: string;
  /** The seat usually held, the default for new entries. */
  seat?: Seat;
  /** The default operating rule for new entries. */
  rule: OperatingRule;
  /**
   * The partners flown for during this job, when they differ from the airline's list (a
   * contract that ended, or one the list does not know yet).
   */
  partners?: string[];
}

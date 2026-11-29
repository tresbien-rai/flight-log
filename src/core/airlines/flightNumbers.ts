/**
 * Flight numbers as an operating number plus, for a regional flight, the marketing carrier.
 * See docs/DESIGN.md §5.
 *
 * A SkyWest leg sold as Delta 5123 is stored as `{ flightNumber: 'SKW5123',
 * marketingCarrier: 'DL' }`: the number as filed, under the operator's ICAO designator, plus
 * the partner's IATA code. A mainline flight has no marketing carrier (`UAL1234`).
 */
import type { FlightNumberStyle } from '../importers/normalize/flightNumber';
import { employmentOn, partnersOf, type AirlineDirectory } from './airlines';
import type { EmploymentPeriod } from './types';

export interface FlightNumber {
  flightNumber: string;
  marketingCarrier?: string;
}

/** Who operated the flight, as far as the flight number is concerned. */
export interface Operator {
  icao: string;
  iata?: string;
  /** IATA codes of the airlines this operator flies for. */
  partners: readonly string[];
}

export type FlightNumberRead =
  | ({ ok: true } & FlightNumber)
  | { ok: false; reason: 'empty' | 'no-employer' | 'not-a-flight-number' };

/** Designator (ICAO 3 letters, or IATA 2 characters with a letter) and number. */
const WITH_DESIGNATOR = /^([A-Z]{3}|[A-Z][A-Z0-9]|[0-9][A-Z])(\d{1,4}[A-Z]?)$/;
const NUMBER_ONLY = /^(\d{1,4}[A-Z]?)$/;

/**
 * The stored form of a flight number under `operator`. A partner code makes it a marketing
 * carrier; the operator's own codes make it the operator's flight; any other designator is
 * kept as it is (a flight for some other airline, or one this app cannot place).
 */
function place(
  designator: string | undefined,
  number: string,
  operator: Operator | undefined,
  partner: string | undefined,
): FlightNumberRead {
  if (!operator) {
    return designator
      ? { ok: true, flightNumber: `${designator}${number}` }
      : { ok: false, reason: 'no-employer' };
  }
  const own =
    designator === undefined || designator === operator.icao || designator === operator.iata;
  if (own) {
    const marketing = partner && partner !== operator.iata ? partner : undefined;
    return marketing
      ? { ok: true, flightNumber: `${operator.icao}${number}`, marketingCarrier: marketing }
      : { ok: true, flightNumber: `${operator.icao}${number}` };
  }
  if (operator.partners.includes(designator)) {
    return { ok: true, flightNumber: `${operator.icao}${number}`, marketingCarrier: designator };
  }
  return { ok: true, flightNumber: `${designator}${number}` };
}

/**
 * What the pilot typed in the flight-number field. `5123` takes the operator's code and the
 * chosen partner; `DL5123` is read as a Delta-marketed flight when Delta is a partner;
 * `SKW5123` is the operating number itself.
 */
export function readFlightNumber(
  typed: string,
  operator: Operator | undefined,
  partner?: string,
): FlightNumberRead {
  const text = typed.replace(/[\s-]+/g, '').toUpperCase();
  if (text === '') return { ok: false, reason: 'empty' };
  const chosen = partner?.trim().toUpperCase() || undefined;
  const only = NUMBER_ONLY.exec(text);
  if (only) return place(undefined, only[1] as string, operator, chosen);
  const both = WITH_DESIGNATOR.exec(text);
  if (both) return place(both[1], both[2] as string, operator, chosen);
  return { ok: false, reason: 'not-a-flight-number' };
}

/** The operator a job stands for, for reading its flight numbers. */
export function operatorOf(period: EmploymentPeriod, airlines: AirlineDirectory): Operator {
  const airline = airlines.byIcao(period.airline);
  return { icao: period.airline, iata: airline?.iata, partners: partnersOf(period, airlines) };
}

/**
 * A stored flight number put into the operating-plus-marketing form by the employer on the
 * flight's date. Used on import: `DL5123` flown at SkyWest becomes `SKW5123` marketed by DL.
 * Unchanged when there is no employer that day, the number is already converted, or its
 * designator is not one the employer flies under.
 */
export function convertFlightNumber(
  stored: FlightNumber,
  date: string,
  employment: readonly EmploymentPeriod[],
  airlines: AirlineDirectory,
): FlightNumber {
  if (stored.marketingCarrier !== undefined) return stored;
  const period = employmentOn(employment, date);
  if (!period) return stored;
  const read = readFlightNumber(stored.flightNumber, operatorOf(period, airlines));
  if (!read.ok) return stored;
  const { ok, ...converted } = read;
  void ok;
  return converted;
}

/** How a flight number with a marketing carrier is shown. */
export type MarketingStyle = 'inline' | 'stacked';

export interface FlightNumberDisplay {
  /** One line: `SKW(DL)5123`, `SKW(DL) 5123`, or `UAL 1234`. */
  text: string;
  /** For the stacked style: the marketing code set small above `operating`. */
  marketing?: string;
  /** The operating number alone, spaced as chosen: `SKW 5123`. */
  operating: string;
}

/** A flight number as shown, by the two display settings. */
export function displayFlightNumber(
  value: FlightNumber,
  spacing: FlightNumberStyle,
): FlightNumberDisplay {
  const upper = value.flightNumber.toUpperCase();
  const m = WITH_DESIGNATOR.exec(upper.replace(/\s+/g, ''));
  const space = spacing === 'spaced' ? ' ' : '';
  const operating = m ? `${m[1]}${space}${m[2]}` : value.flightNumber;
  const marketing = value.marketingCarrier;
  if (!marketing || !m) return { text: operating, operating };
  return { text: `${m[1]}(${marketing})${space}${m[2]}`, marketing, operating };
}

/**
 * Every form a search for this flight should match: `SKW5123`, `DL5123`, `5123`. Search
 * compares without spaces.
 */
export function flightNumberSearchForms(value: FlightNumber): string[] {
  const m = WITH_DESIGNATOR.exec(value.flightNumber.toUpperCase().replace(/\s+/g, ''));
  if (!m) return [value.flightNumber.toUpperCase()];
  const forms = [`${m[1]}${m[2]}`, m[2] as string];
  if (value.marketingCarrier) forms.push(`${value.marketingCarrier}${m[2]}`);
  return forms;
}

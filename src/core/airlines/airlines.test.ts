import { describe, expect, it } from 'vitest';
import {
  airlineDirectory,
  completeAirlines,
  completeEmployment,
  convertFlightNumber,
  displayFlightNumber,
  employmentOn,
  flightNumberSearchForms,
  operatorOf,
  partnersOf,
  readFlightNumber,
  type EmploymentPeriod,
  type Operator,
} from './index';

const airlines = airlineDirectory();
const SKYWEST: Operator = { icao: 'SKW', iata: 'OO', partners: ['AA', 'AS', 'DL', 'UA'] };
const UNITED: Operator = { icao: 'UAL', iata: 'UA', partners: [] };

const jobs: EmploymentPeriod[] = [
  { id: 'j1', airline: 'GJS', from: '2019-03-01', to: '2021-06-30', seat: 'SIC', rule: '121' },
  { id: 'j2', airline: 'SKW', from: '2021-07-15', seat: 'PIC', rule: '121' },
];

describe('airlineDirectory', () => {
  it('finds airlines by either code, case-insensitively', () => {
    expect(airlines.byIcao('skw')?.name).toBe('SkyWest Airlines');
    expect(airlines.byIata('dl')?.icao).toBe('DAL');
    expect(airlines.byIcao('XXX')).toBeUndefined();
  });

  it('lets the pilot’s own airlines add to and replace the starter list', () => {
    const own = airlineDirectory([
      { icao: 'SKW', iata: 'OO', name: 'SkyWest', partners: ['DL'] },
      { icao: 'CPZ', iata: 'C5', name: 'Compass Airlines', partners: ['DL', 'AA'] },
    ]);
    expect(own.byIcao('SKW')?.partners).toEqual(['DL']);
    expect(own.byIata('OO')?.name).toBe('SkyWest');
    expect(own.byIata('C5')?.icao).toBe('CPZ');
    expect(own.all.filter((a) => a.icao === 'SKW')).toHaveLength(1);
  });
});

describe('employment', () => {
  it('finds the job on a date, inclusive at both ends', () => {
    expect(employmentOn(jobs, '2019-03-01')?.id).toBe('j1');
    expect(employmentOn(jobs, '2021-06-30')?.id).toBe('j1');
    expect(employmentOn(jobs, '2021-07-01')).toBeUndefined();
    expect(employmentOn(jobs, '2026-11-29')?.id).toBe('j2');
    expect(employmentOn(jobs, '2018-01-01')).toBeUndefined();
  });

  it('prefers the later start when two jobs overlap', () => {
    const overlapping = [{ ...jobs[0]!, to: undefined }, jobs[1]!];
    expect(employmentOn(overlapping, '2024-01-01')?.id).toBe('j2');
  });

  it('takes a job’s own partner list over the airline’s', () => {
    expect(partnersOf(jobs[1]!, airlines)).toEqual(['AA', 'AS', 'DL', 'UA']);
    expect(partnersOf({ ...jobs[1]!, partners: ['dl'] }, airlines)).toEqual(['DL']);
    expect(partnersOf({ ...jobs[1]!, airline: 'ZZZ' }, airlines)).toEqual([]);
  });

  it('reads stored timelines and airlines, dropping what is malformed', () => {
    expect(
      completeEmployment([
        { id: 'b', airline: 'skw', from: '2021-07-15', seat: 'PIC', rule: '121' },
        { id: 'a', airline: 'GJS', from: '2019-03-01', to: '2021-06-30', rule: 'x' },
        { airline: 'SKW' },
        'nonsense',
      ]),
    ).toEqual([
      { id: 'a', airline: 'GJS', from: '2019-03-01', to: '2021-06-30', rule: '121' },
      { id: 'b', airline: 'SKW', from: '2021-07-15', seat: 'PIC', rule: '121' },
    ]);
    expect(completeEmployment(undefined)).toEqual([]);
    expect(
      completeAirlines([{ icao: 'cpz', name: ' Compass ', iata: 'c5', partners: ['dl', 3] }, {}]),
    ).toEqual([{ icao: 'CPZ', name: 'Compass', iata: 'C5', partners: ['DL'] }]);
  });
});

describe('readFlightNumber', () => {
  it('takes four digits and a partner as the operating number and marketing carrier', () => {
    expect(readFlightNumber('5123', SKYWEST, 'DL')).toEqual({
      ok: true,
      flightNumber: 'SKW5123',
      marketingCarrier: 'DL',
    });
    expect(readFlightNumber(' 5123 ', SKYWEST)).toEqual({ ok: true, flightNumber: 'SKW5123' });
  });

  it('reads a partner’s number as a marketed flight', () => {
    expect(readFlightNumber('DL 5123', SKYWEST)).toEqual({
      ok: true,
      flightNumber: 'SKW5123',
      marketingCarrier: 'DL',
    });
    expect(readFlightNumber('dl-5123', SKYWEST, 'UA')).toMatchObject({ marketingCarrier: 'DL' });
  });

  it('reads the operator’s own codes as its own number', () => {
    expect(readFlightNumber('SKW5123', SKYWEST, 'AA')).toEqual({
      ok: true,
      flightNumber: 'SKW5123',
      marketingCarrier: 'AA',
    });
    expect(readFlightNumber('OO5123', SKYWEST)).toEqual({ ok: true, flightNumber: 'SKW5123' });
  });

  it('gives a mainline flight no marketing carrier', () => {
    expect(readFlightNumber('UA1234', UNITED)).toEqual({ ok: true, flightNumber: 'UAL1234' });
    expect(readFlightNumber('1234', UNITED, 'UA')).toEqual({ ok: true, flightNumber: 'UAL1234' });
  });

  it('keeps another airline’s number as typed', () => {
    expect(readFlightNumber('B6 123', SKYWEST)).toEqual({ ok: true, flightNumber: 'B6123' });
  });

  it('needs an employer for bare digits, and refuses what is not a flight number', () => {
    expect(readFlightNumber('5123', undefined)).toEqual({ ok: false, reason: 'no-employer' });
    expect(readFlightNumber('DL5123', undefined)).toEqual({ ok: true, flightNumber: 'DL5123' });
    expect(readFlightNumber('', SKYWEST)).toEqual({ ok: false, reason: 'empty' });
    expect(readFlightNumber('ferry', SKYWEST)).toEqual({
      ok: false,
      reason: 'not-a-flight-number',
    });
  });
});

describe('convertFlightNumber', () => {
  it('converts by the employer on the flight’s date', () => {
    expect(convertFlightNumber({ flightNumber: 'DL5123' }, '2024-05-01', jobs, airlines)).toEqual({
      flightNumber: 'SKW5123',
      marketingCarrier: 'DL',
    });
    // At GoJet, United's partner: UA numbers were GoJet's.
    expect(convertFlightNumber({ flightNumber: 'UA3456' }, '2020-01-01', jobs, airlines)).toEqual({
      flightNumber: 'GJS3456',
      marketingCarrier: 'UA',
    });
  });

  it('leaves alone what it cannot place', () => {
    const delta = { flightNumber: 'DL5123' };
    expect(convertFlightNumber(delta, '2021-07-05', jobs, airlines)).toBe(delta);
    const done = { flightNumber: 'SKW5123', marketingCarrier: 'DL' };
    expect(convertFlightNumber(done, '2024-05-01', jobs, airlines)).toBe(done);
    // At GoJet, a Delta number was not one of its own.
    expect(convertFlightNumber(delta, '2020-01-01', jobs, airlines)).toEqual(delta);
  });

  it('uses the operator for its own job', () => {
    expect(operatorOf(jobs[1]!, airlines)).toEqual(SKYWEST);
  });
});

describe('displayFlightNumber', () => {
  it('shows both codes inline, or the parts for stacking', () => {
    expect(
      displayFlightNumber({ flightNumber: 'SKW5123', marketingCarrier: 'DL' }, 'joined'),
    ).toEqual({
      text: 'SKW(DL)5123',
      marketing: 'DL',
      operating: 'SKW5123',
    });
    expect(
      displayFlightNumber({ flightNumber: 'SKW5123', marketingCarrier: 'DL' }, 'spaced'),
    ).toEqual({
      text: 'SKW(DL) 5123',
      marketing: 'DL',
      operating: 'SKW 5123',
    });
  });

  it('shows a flight without a marketing carrier, or an odd one, plainly', () => {
    expect(displayFlightNumber({ flightNumber: 'UAL1234' }, 'spaced')).toEqual({
      text: 'UAL 1234',
      operating: 'UAL 1234',
    });
    expect(displayFlightNumber({ flightNumber: 'FERRY' }, 'spaced').text).toBe('FERRY');
  });

  it('lets a search find the flight by any of its numbers', () => {
    expect(flightNumberSearchForms({ flightNumber: 'SKW5123', marketingCarrier: 'DL' })).toEqual([
      'SKW5123',
      '5123',
      'DL5123',
    ]);
  });
});

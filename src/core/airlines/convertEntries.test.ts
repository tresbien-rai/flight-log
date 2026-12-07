import { describe, expect, it } from 'vitest';
import { makeEntry } from '../validation/testing';
import { airlineDirectory, convertEntryFlightNumbers, type EmploymentPeriod } from './index';

const airlines = airlineDirectory();
const jobs: EmploymentPeriod[] = [
  { id: 'j2', airline: 'SKW', from: '2021-07-15', seat: 'PIC', rule: '121' },
];

describe('convertEntryFlightNumbers', () => {
  it('converts airline flights by the employer on their date, and counts them', () => {
    const entries = [
      makeEntry({ id: 'a', date: '2024-05-01', rule: '121', flightNumber: 'DL5123' }),
      makeEntry({ id: 'b', date: '2024-05-01', rule: '121', flightNumber: '5124' }),
    ];
    const { entries: out, converted } = convertEntryFlightNumbers(entries, jobs, airlines);
    expect(converted).toBe(2);
    expect(out[0]).toMatchObject({ flightNumber: 'SKW5123', marketingCarrier: 'DL' });
    expect(out[1]).toMatchObject({ flightNumber: 'SKW5124' });
    expect(out[1]?.marketingCarrier).toBeUndefined();
    expect(entries[0]?.flightNumber).toBe('DL5123');
  });

  it('leaves GA flights, converted numbers and flights before the job alone', () => {
    const entries = [
      makeEntry({ id: 'ga', date: '2024-05-01', rule: '91', flightNumber: '5123' }),
      makeEntry({
        id: 'done',
        date: '2024-05-01',
        rule: '121',
        flightNumber: 'SKW5123',
        marketingCarrier: 'DL',
      }),
      makeEntry({ id: 'own', date: '2024-05-01', rule: '121', flightNumber: 'SKW5125' }),
      makeEntry({ id: 'before', date: '2020-01-01', rule: '121', flightNumber: 'DL5123' }),
      makeEntry({ id: 'none', date: '2024-05-01', rule: '121' }),
    ];
    const { entries: out, converted } = convertEntryFlightNumbers(entries, jobs, airlines);
    expect(converted).toBe(0);
    out.forEach((e, i) => expect(e).toBe(entries[i]));
  });
});

/**
 * Opening an entry for editing and saving it untouched must change nothing. Checked on every
 * flight, simulator session and ground session of the synthetic exports in `fixtures/`, converted as the Import screen does, with the
 * real airport table, in both clock modes.
 */
import { describe, expect, it } from 'vitest';
import { airlineDirectory } from '@core/airlines';
import { createAirportLookup, type AirportData } from '@core/airports';
import airportData from '@core/airports/airports.data.json' with { type: 'json' };
import { editBetween } from '@core/entries';
import { importForeFlight, importLogTen, toLogbook } from '@core/importers';
import type { Entry } from '@core/model';
import foreflightSample from '../../../fixtures/foreflight/sample.csv?raw';
import logtenSample from '../../../fixtures/logten/sample.txt?raw';
import foreflightPair from '../../../fixtures/pair/foreflight.csv?raw';
import logtenPair from '../../../fixtures/pair/logten.txt?raw';
import { evaluateForm, formFromEntry, hasForm, type FormContext } from './entryForm';

const airports = createAirportLookup(airportData as unknown as AirportData);
const FILES = [
  ['logten', 'fixtures/logten/sample.txt', logtenSample],
  ['foreflight', 'fixtures/foreflight/sample.csv', foreflightSample],
  ['logten', 'fixtures/pair/logten.txt', logtenPair],
  ['foreflight', 'fixtures/pair/foreflight.csv', foreflightPair],
] as const;

/** What an entry needs before it can be saved: some time of its own kind. */
const LENGTH: Record<Entry['kind'], (e: Entry) => number> = {
  flight: (e) => e.durations.total,
  simulator: (e) => e.durations.simulator,
  ground: (e) => e.durations.groundTraining,
};

describe('editing an imported entry untouched', () => {
  it('changes nothing on any entry of the fixture exports', () => {
    const changed: string[] = [];
    let checked = 0;
    let sessions = 0;
    let grounds = 0;
    let gaFlights = 0;
    let instruction = 0;
    for (const [source, file, text] of FILES) {
      const imported = source === 'logten' ? importLogTen(text) : importForeFlight(text);
      const converted = toLogbook(imported, { airports }).logbook;
      // The fixtures are GA flying: once with their own rules, on the GA and instruction
      // forms, and once as Part 121, where every flight but instruction takes the airline
      // form. Between them, each form meets every shape of imported entry, with and without
      // clock times and meter readings.
      const asAirline = {
        ...converted,
        entries: converted.entries.map((e) =>
          e.kind === 'flight' && e.durations.dualGiven === 0 ? { ...e, rule: '121' as const } : e,
        ),
      };
      for (const [form, logbook] of [
        ['ga', converted],
        ['airline', asAirline],
      ] as const) {
        const ctx: FormContext = {
          airports,
          logbook,
          employment: [],
          airlines: airlineDirectory(),
        };
        // An entry with no time at all cannot be saved until it has some (or is deleted).
        // Sessions are the same either way: they are tried once.
        const legs = logbook.entries.filter(
          (e) => hasForm(e) && LENGTH[e.kind](e) > 0 && (form === 'ga' || e.kind === 'flight'),
        );
        sessions += legs.filter((e) => e.kind === 'simulator').length;
        grounds += legs.filter((e) => e.kind === 'ground').length;
        if (form === 'ga') {
          gaFlights += legs.filter((e) => e.kind === 'flight').length;
          instruction += legs.filter((e) => e.durations.dualGiven > 0).length;
        }
        checked += legs.length;
        for (const leg of legs) {
          for (const clockMode of ['utc', 'local'] as const) {
            const result = evaluateForm(formFromEntry(leg, ctx, { clockMode }), ctx, {
              now: '2026-12-06T21:00Z',
              newId: 'unused',
            });
            if (result.finished.ok && result.unchanged) continue;
            const what = result.finished.ok
              ? JSON.stringify(editBetween(leg, result.finished.entry, 'x')?.changes)
              : result.problems.map((p) => p.message).join('; ');
            changed.push(
              `${form} ${file} ${leg.date} ${leg.from}-${leg.to} (${clockMode}): ${what}`,
            );
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5);
    expect(sessions).toBe(5);
    expect(grounds).toBe(3);
    expect(gaFlights).toBeGreaterThan(5);
    expect(instruction).toBeGreaterThan(0);
    expect(changed).toEqual([]);
  });
});

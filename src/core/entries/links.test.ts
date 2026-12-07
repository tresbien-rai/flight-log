import { describe, expect, it } from 'vitest';
import type { Entry } from '../model';
import { makeEntry } from '../validation/testing';
import { linkTypedToImported } from './links';

const imported = (over: Parameters<typeof makeEntry>[0]): Entry =>
  makeEntry({ source: { kind: 'import', batchId: 'foreflight' }, ...over });
const typed = (over: Parameters<typeof makeEntry>[0]): Entry =>
  makeEntry({ source: { kind: 'manual' }, ...over });

const LEG = {
  date: '2026-06-30',
  airframeId: 'af:N700SK',
  from: 'KSLC',
  to: 'KLAX',
  out: '2026-06-30T00:30Z',
  in: '2026-06-30T02:15Z',
};

describe('linkTypedToImported', () => {
  it('links a typed leg to the same leg in an export, out times a few minutes apart', () => {
    const links = linkTypedToImported(
      [imported({ id: 'ff:1', ...LEG, out: '2026-06-30T00:33Z' })],
      [typed({ id: 'm-1', ...LEG })],
    );
    expect([...links]).toEqual([['m-1', 'ff:1']]);
  });

  it('does not link another aircraft, other airports, another day or a distant out time', () => {
    const others = [
      imported({ id: 'ff:tail', ...LEG, airframeId: 'af:N701SK' }),
      imported({ id: 'ff:to', ...LEG, to: 'KSFO' }),
      imported({ id: 'ff:day', ...LEG, date: '2026-07-01' }),
      imported({ id: 'ff:late', ...LEG, out: '2026-06-30T00:40Z' }),
    ];
    expect(linkTypedToImported(others, [typed({ id: 'm-1', ...LEG })]).size).toBe(0);
  });

  it('matches by length when either has no out time, and pairs the closest first', () => {
    const noTimes = { date: '2026-06-30', airframeId: 'af:N12345', from: 'KSLC', to: 'KSLC' };
    const links = linkTypedToImported(
      [
        imported({ id: 'ff:a', ...noTimes, durations: { total: 66 } }),
        imported({ id: 'ff:b', ...noTimes, durations: { total: 60 } }),
        imported({ id: 'ff:c', ...noTimes, durations: { total: 90 } }),
      ],
      [
        typed({ id: 'm-1', ...noTimes, durations: { total: 61 } }),
        typed({ id: 'm-2', ...noTimes, durations: { total: 65 } }),
      ],
    );
    expect(Object.fromEntries(links)).toEqual({ 'm-1': 'ff:b', 'm-2': 'ff:a' });
  });

  it('links simulator and ground sessions by device and length', () => {
    const sim = {
      kind: 'simulator' as const,
      date: '2026-06-30',
      airframeId: undefined,
      deviceId: 'dev:FFS-1',
    };
    const links = linkTypedToImported(
      [
        imported({ id: 'ff:s', ...sim, durations: { total: 0, simulator: 240 } }),
        imported({
          id: 'ff:g',
          kind: 'ground',
          date: '2026-06-30',
          durations: { total: 0, groundTraining: 90 },
        }),
      ],
      [
        typed({ id: 'm-s', ...sim, durations: { total: 0, simulator: 240 } }),
        typed({
          id: 'm-x',
          ...sim,
          deviceId: 'dev:FTD-2',
          durations: { total: 0, simulator: 240 },
        }),
        typed({
          id: 'm-g',
          kind: 'ground',
          date: '2026-06-30',
          durations: { total: 0, groundTraining: 90 },
        }),
      ],
    );
    expect(Object.fromEntries(links)).toEqual({ 'm-s': 'ff:s', 'm-g': 'ff:g' });
  });

  it('keeps a link made before, even after the typed leg has changed', () => {
    const links = linkTypedToImported(
      [imported({ id: 'ff:1', ...LEG }), imported({ ...LEG, id: 'ff:2' })],
      [typed({ id: 'm-1', ...LEG, out: '2026-06-30T01:30Z', linkedImportId: 'ff:2' })],
    );
    expect([...links]).toEqual([['m-1', 'ff:2']]);
  });

  it('links neither deleted typed entries nor imported ones twice', () => {
    const links = linkTypedToImported(
      [imported({ id: 'ff:1', ...LEG })],
      [
        typed({ id: 'm-0', ...LEG, deletedAt: '2026-07-01T00:00Z' }),
        typed({ id: 'm-1', ...LEG }),
        typed({ id: 'm-2', ...LEG }),
      ],
    );
    expect([...links]).toEqual([['m-1', 'ff:1']]);
  });
});

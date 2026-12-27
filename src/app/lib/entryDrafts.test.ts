import { describe, expect, it } from 'vitest';
import { airlineDirectory } from '@core/airlines';
import { newDraft } from '@core/entries';
import type { ProfileId } from '@core/profiles';
import {
  isTouched,
  leaveFor,
  readKept,
  readKeptEdits,
  remaining,
  sameOrigin,
  toKeep,
  withKeptEdit,
} from './entryDrafts';
import { formFromDraft, type FormState } from './entryForm';

const form = (profile: ProfileId = 'airline', overrides: Partial<FormState> = {}): FormState => ({
  ...formFromDraft(
    newDraft(profile, '2026-06-30'),
    { employment: [], airlines: airlineDirectory() },
    { clockMode: 'utc' },
  ),
  ...overrides,
});

describe('isTouched', () => {
  it('compares with the form as opened, blank texts being none', () => {
    const start = form();
    expect(isTouched(form(), start)).toBe(false);
    expect(isTouched(form('airline', { times: { out: '' } }), start)).toBe(false);
    const turned = Object.fromEntries(Object.entries(start).reverse()) as unknown as FormState;
    expect(isTouched(turned, start)).toBe(false);
    expect(isTouched(form('airline', { times: { out: '1514' } }), start)).toBe(true);
    expect(isTouched(form('airline', { from: 'SLC' }), start)).toBe(true);
    // Clearing what was filled in is a change; so is anything in a form brought back.
    expect(isTouched(start, form('airline', { from: 'SLC' }))).toBe(true);
    expect(isTouched(start, undefined)).toBe(true);
  });
});

describe('leaving a form for another kind of entry', () => {
  it('sets aside what was typed and gives it back', () => {
    const leg = form('airline', { from: 'SLC' });
    const away = leaveFor('ga', leg, true, {});
    expect(away).toEqual({ others: { airline: leg } });
    expect(leaveFor('airline', form('ga'), false, away.others)).toEqual({
      back: leg,
      others: {},
    });
  });

  it('keeps the form typed in when the one on screen is blank', () => {
    const leg = form('airline', { from: 'SLC' });
    const open = { state: form('ga'), others: { airline: leg } };
    expect(toKeep(open, false)).toEqual({ state: leg, others: {} });
    expect(toKeep(open, true)).toBe(open);
    expect(toKeep({ state: form(), others: {} }, false)).toBeNull();
    expect(remaining({})).toBeUndefined();
  });
});

describe('reading what was kept', () => {
  it('gives back a kept form with its other forms and origin', () => {
    const kept = {
      state: form('airline', { from: 'SLC', pilotFlying: false }),
      others: { ga: form('ga', { remarks: 'x' }) },
      origin: { after: 'm1', as: 'next' as const },
    };
    expect(readKept(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });

  it('reads a bare form from an older version, where an unticked PF said nothing', () => {
    const old = form('airline', { from: 'SLC', pilotFlying: false });
    expect(readKept(old)).toEqual({ state: { ...old, pilotFlying: null }, others: {} });
    expect(readKept({ ...old, pilotFlying: true })?.state.pilotFlying).toBe(true);
  });

  it('ignores anything else', () => {
    for (const bad of [null, undefined, 'x', [], {}, { state: {} }, { state: { profile: 'x' } }])
      expect(readKept(bad)).toBeUndefined();
    expect(readKeptEdits(null)).toEqual({});
    expect(readKeptEdits({ a: { state: 1 } })).toEqual({});
  });

  it('keeps unsaved edits by entry, and reads the single one of older versions', () => {
    const one = { state: form('airline', { remarks: 'one' }), others: {} };
    const two = { state: form('ga', { remarks: 'two' }), others: {} };
    expect(readKeptEdits({ id: 'a', state: one.state })).toEqual({ a: one });
    const both = withKeptEdit({ a: one }, 'b', two);
    expect(readKeptEdits(both)).toEqual({ a: one, b: two });
    expect(withKeptEdit(both!, 'a', null)).toEqual({ b: two });
    expect(withKeptEdit({ b: two }, 'b', null)).toBeNull();
  });

  it('tells where a new leg was started from', () => {
    expect(sameOrigin({ after: 'a', as: 'next' }, { after: 'a', as: 'next' })).toBe(true);
    expect(sameOrigin({ after: 'a', as: 'next' }, { after: 'a', as: 'return' })).toBe(false);
    expect(sameOrigin({ after: 'a', as: 'next' }, undefined)).toBe(false);
  });
});

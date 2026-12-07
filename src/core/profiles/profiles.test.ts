import { describe, expect, it } from 'vitest';
import { makeEntry } from '../validation/testing';
import {
  completeProfileSettings,
  FORM_FIELDS,
  isOptional,
  isShown,
  PROFILE_IDS,
  PROFILES,
  profileFor,
} from './index';

describe('profiles', () => {
  it('describe every part of the form for each of the five', () => {
    expect(Object.keys(PROFILES)).toEqual([...PROFILE_IDS]);
    for (const id of PROFILE_IDS) {
      expect(Object.keys(PROFILES[id].fields).sort()).toEqual([...FORM_FIELDS].sort());
      expect(PROFILES[id].id).toBe(id);
    }
  });

  it('match DESIGN §5: airline shows flight number, block times and PF; hides solo flying', () => {
    const airline = PROFILES.airline;
    expect(airline.rule).toBe('121');
    expect(airline.totalFrom).toBe('block');
    for (const f of ['flightNumber', 'blockTimes', 'pilotFlying', 'crewPilots'] as const) {
      expect(isShown(airline, f)).toBe(true);
    }
    expect(isShown(airline, 'crewCabin')).toBe(false);
    expect(isShown(airline, 'hobbs')).toBe(false);
    expect(airline.followTotal).toEqual(['seat', 'crossCountry']);
  });

  it('show passenger count on airline legs by default, and let GA switch it on', () => {
    expect(isShown(PROFILES.airline, 'passengerCount')).toBe(true);
    expect(isOptional(PROFILES.airline, 'passengerCount')).toBe(true);
    expect(isShown(PROFILES.ga, 'passengerCount')).toBe(false);
    expect(isShown(PROFILES.ga, 'passengerCount', { ga: { passengerCount: true } })).toBe(true);
    expect(isShown(PROFILES.instruction, 'passengerCount')).toBe(false);
    expect(isOptional(PROFILES.ground, 'marks')).toBe(false);
  });

  it('give a simulator session no airports, landings or flight number', () => {
    const sim = PROFILES.simulator;
    expect(sim.kind).toBe('simulator');
    for (const f of ['flightNumber', 'takeoffsLandings', 'route', 'blockTimes'] as const) {
      expect(isShown(sim, f)).toBe(false);
    }
    expect(sim.deriveNight).toBe(false);
  });

  it('give a ground session its length, an instructor and remarks, with nothing to switch', () => {
    const ground = PROFILES.ground;
    expect(ground.kind).toBe('ground');
    expect(isShown(ground, 'crewInstruction')).toBe(true);
    expect(FORM_FIELDS.filter((f) => isShown(ground, f))).toEqual(['crewInstruction']);
    expect(FORM_FIELDS.some((f) => isOptional(ground, f))).toBe(false);
  });

  it('let instruction given fill PIC and dual given from the total', () => {
    expect(PROFILES.instruction.followTotal).toEqual(['pic', 'dualGiven']);
  });
});

describe('switches', () => {
  it('turn optional parts on and off, and nothing else', () => {
    const airline = PROFILES.airline;
    expect(isOptional(airline, 'crewCabin')).toBe(true);
    expect(isShown(airline, 'crewCabin', { airline: { crewCabin: true } })).toBe(true);
    expect(isOptional(airline, 'flightNumber')).toBe(false);
    expect(isShown(airline, 'flightNumber', { airline: { flightNumber: false } })).toBe(true);
    expect(isShown(airline, 'hobbs', { airline: { hobbs: true } })).toBe(false);
    expect(isShown(PROFILES.ga, 'route')).toBe(true);
    expect(isShown(PROFILES.ga, 'route', { ga: { route: false } })).toBe(false);
  });

  it('are read from storage keeping only real switches', () => {
    expect(
      completeProfileSettings({
        airline: { crewCabin: true, flightNumber: false, nonsense: true, holds: 'yes' },
        nobody: { route: true },
        ga: {},
      }),
    ).toEqual({ airline: { crewCabin: true } });
    expect(completeProfileSettings(null)).toEqual({});
  });
});

describe('profileFor', () => {
  it('picks the profile an entry would be edited with', () => {
    expect(profileFor(makeEntry({ rule: '121' }))).toBe('airline');
    expect(profileFor(makeEntry({ rule: '91' }))).toBe('ga');
    expect(profileFor(makeEntry({ durations: { dualGiven: 60 } }))).toBe('instruction');
    expect(profileFor(makeEntry({ kind: 'simulator' }))).toBe('simulator');
    expect(profileFor(makeEntry({ kind: 'ground', rule: '91' }))).toBe('ground');
  });
});

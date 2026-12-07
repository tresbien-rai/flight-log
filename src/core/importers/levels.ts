/**
 * The pilot's old dual-given custom durations (DG-PPL, DG-IRA, DG-CPL) as level-of-instruction
 * ticks. A level is ticked where its column has time; a value that is not the whole dual given
 * is reported rather than guessed at. See docs/DESIGN.md §5, "Fields".
 */
import type { CustomValue, InstructionLevel } from '../model';
import { INSTRUCTION_LEVELS } from '../model';

/** The custom field each level replaces, as `COLUMN_PRESETS` names them. */
export const LEVEL_FIELDS: Record<InstructionLevel, { custom: string; short: string }> = {
  private: { custom: 'dualGivenPPL', short: 'DG-PPL' },
  instrument: { custom: 'dualGivenIRA', short: 'DG-IRA' },
  commercial: { custom: 'dualGivenCPL', short: 'DG-CPL' },
};

const hours = (minutes: number) => (minutes / 60).toFixed(1);

/**
 * Takes the level fields out of `custom`: the levels they tick, the custom values left, and
 * a message for each value that is not the whole dual given.
 */
export function levelsFromCustom(
  custom: Readonly<Record<string, CustomValue>>,
  dualGiven: number,
): { levels: InstructionLevel[]; custom: Record<string, CustomValue>; problems: string[] } {
  const rest: Record<string, CustomValue> = { ...custom };
  const levels: InstructionLevel[] = [];
  const problems: string[] = [];
  for (const level of INSTRUCTION_LEVELS) {
    const { custom: key, short } = LEVEL_FIELDS[level];
    if (!(key in rest)) continue;
    const value = rest[key];
    delete rest[key];
    const minutes = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    if (minutes <= 0) continue;
    if (dualGiven <= 0) {
      problems.push(
        `${short} has ${hours(minutes)} h but the flight has no dual given, so no level is ticked.`,
      );
      continue;
    }
    levels.push(level);
    if (minutes !== dualGiven) {
      problems.push(
        `${short} has ${hours(minutes)} h of the ${hours(dualGiven)} h dual given; the level is ticked for the whole of it.`,
      );
    }
  }
  return { levels, custom: rest, problems };
}

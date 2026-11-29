import { useMemo } from 'react';
import {
  airlineDirectory,
  completeAirlines,
  completeEmployment,
  type Airline,
  type AirlineDirectory,
  type EmploymentPeriod,
} from '@core/airlines';
import { useProfileDoc } from './useProfileDoc';

/** The pilot's own airlines, and the directory they make with the starter list. */
export function useAirlines(): {
  own: Airline[];
  directory: AirlineDirectory;
  ready: boolean;
  save: (own: Airline[]) => Promise<void>;
} {
  const { value: own, ready, save } = useProfileDoc('airlines', completeAirlines);
  const directory = useMemo(() => airlineDirectory(own), [own]);
  return { own, directory, ready, save };
}

/** The employment timeline, oldest first. */
export function useEmployment(): {
  periods: EmploymentPeriod[];
  ready: boolean;
  save: (periods: EmploymentPeriod[]) => Promise<void>;
} {
  const { value, ready, save } = useProfileDoc('employment', completeEmployment);
  return {
    periods: value,
    ready,
    save: (periods) => save(completeEmployment(periods)),
  };
}

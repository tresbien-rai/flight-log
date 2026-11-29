import type { Airline } from './types';

/**
 * A starter list of US airlines and the partners each regional flies for. Partners change
 * with contracts, so this is a starting point the pilot can correct (Settings), and each
 * employment period can name its own partners. Codes are the published ICAO and IATA
 * designators.
 */
export const STARTER_AIRLINES: readonly Airline[] = [
  // Mainline
  { icao: 'AAL', iata: 'AA', name: 'American Airlines' },
  { icao: 'ASA', iata: 'AS', name: 'Alaska Airlines' },
  { icao: 'DAL', iata: 'DL', name: 'Delta Air Lines' },
  { icao: 'UAL', iata: 'UA', name: 'United Airlines' },
  // Regional
  { icao: 'SKW', iata: 'OO', name: 'SkyWest Airlines', partners: ['AA', 'AS', 'DL', 'UA'] },
  { icao: 'RPA', iata: 'YX', name: 'Republic Airways', partners: ['AA', 'DL', 'UA'] },
  { icao: 'EDV', iata: '9E', name: 'Endeavor Air', partners: ['DL'] },
  { icao: 'ENY', iata: 'MQ', name: 'Envoy Air', partners: ['AA'] },
  { icao: 'JIA', iata: 'OH', name: 'PSA Airlines', partners: ['AA'] },
  { icao: 'PDT', iata: 'PT', name: 'Piedmont Airlines', partners: ['AA'] },
  { icao: 'QXE', iata: 'QX', name: 'Horizon Air', partners: ['AS'] },
  { icao: 'ASH', iata: 'YV', name: 'Mesa Airlines', partners: ['UA'] },
  { icao: 'GJS', iata: 'G7', name: 'GoJet Airlines', partners: ['UA'] },
];

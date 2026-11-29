import type { MarketingStyle } from '@core/airlines';
import type { FlightNumberStyle, NameOrder } from '@core/importers';

/** How things are written on screen. Changed in Settings. */
export interface DisplayPrefs {
  nameOrder: NameOrder;
  flightNumberStyle: FlightNumberStyle;
  /** How a partner's code is shown with the operating number. */
  marketingStyle: MarketingStyle;
}

export const DEFAULT_PREFS: DisplayPrefs = {
  nameOrder: 'family-first',
  flightNumberStyle: 'spaced',
  marketingStyle: 'inline',
};

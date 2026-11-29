import type { MarketingStyle } from '@core/airlines';
import type { FlightNumberStyle, NameOrder } from '@core/importers';
import type { DisplayPrefs } from '../lib/prefs';
import { usePreference } from './usePreference';

const isNameOrder = (value: unknown): value is NameOrder =>
  value === 'family-first' || value === 'given-first';
const isFlightNumberStyle = (value: unknown): value is FlightNumberStyle =>
  value === 'spaced' || value === 'joined';
const isMarketingStyle = (value: unknown): value is MarketingStyle =>
  value === 'inline' || value === 'stacked';

/** How names and flight numbers are written on screen. Remembered in the store's settings. */
export function useDisplayPrefs(): {
  prefs: DisplayPrefs;
  setNameOrder: (order: NameOrder) => void;
  setFlightNumberStyle: (style: FlightNumberStyle) => void;
  setMarketingStyle: (style: MarketingStyle) => void;
} {
  const [nameOrder, setNameOrder] = usePreference('app.nameOrder', 'family-first', isNameOrder);
  const [flightNumberStyle, setFlightNumberStyle] = usePreference(
    'app.flightNumberStyle',
    'spaced',
    isFlightNumberStyle,
  );
  const [marketingStyle, setMarketingStyle] = usePreference(
    'app.marketingStyle',
    'inline',
    isMarketingStyle,
  );
  return {
    prefs: { nameOrder, flightNumberStyle, marketingStyle },
    setNameOrder,
    setFlightNumberStyle,
    setMarketingStyle,
  };
}

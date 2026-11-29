import { displayFlightNumber, type MarketingStyle } from '@core/airlines';
import type { FlightNumberStyle } from '@core/importers';

/**
 * A flight number as the pilot chose to see it: `SKW(DL) 5123` on one line, or the partner's
 * code set small above the operating number. Screen readers hear the one-line form.
 */
export function FlightNumberText({
  flightNumber,
  marketingCarrier,
  spacing,
  marketingStyle,
}: {
  flightNumber: string;
  marketingCarrier?: string;
  spacing: FlightNumberStyle;
  marketingStyle: MarketingStyle;
}) {
  const shown = displayFlightNumber({ flightNumber, marketingCarrier }, spacing);
  if (!shown.marketing || marketingStyle === 'inline') return <>{shown.text}</>;
  return (
    <ruby className="flight-number-stacked" aria-label={shown.text}>
      {shown.operating}
      <rt>{shown.marketing}</rt>
    </ruby>
  );
}

import {
  completeProfileSettings,
  FORM_FIELDS,
  isOptional,
  isShown,
  PROFILE_IDS,
  PROFILES,
  type FormField,
  type ProfileSettings,
} from '@core/profiles';
import { useProfileDoc } from '../hooks/useProfileDoc';

export const FIELD_LABELS: Record<FormField, string> = {
  flightNumber: 'Flight number',
  blockTimes: 'Out, off, on and in times',
  scheduledTimes: 'Scheduled times',
  hobbs: 'Hobbs meter',
  tach: 'Tach meter',
  route: 'Route',
  seat: 'Seat',
  pilotFlying: 'Pilot flying',
  takeoffsLandings: 'Takeoffs and landings',
  approaches: 'Approaches',
  holds: 'Holds',
  goArounds: 'Go-arounds and missed approaches',
  crewPilots: 'Other pilots',
  crewCabin: 'Flight attendants',
  crewInstruction: 'Instructor, student or examiner',
  passengers: 'Passengers by name',
  passengerCount: 'Passenger count',
  marks: 'Flight review, IPC, checkride and 61.58 marks',
  custom: 'Your custom fields',
};

/** Which optional parts of the entry form each kind of flying shows. */
export function EntryFormSettings() {
  const { value: settings, save } = useProfileDoc('profileSettings', completeProfileSettings);

  const toggle = (id: (typeof PROFILE_IDS)[number], field: FormField, on: boolean) => {
    const next: ProfileSettings = { ...settings, [id]: { ...settings[id], [field]: on } };
    void save(next);
  };

  return (
    <fieldset className="settings-group">
      <legend className="section-title">Entry form</legend>
      <p className="lede">
        Optional parts of the form for each kind of flying. A part that is switched off keeps what
        it holds (a schedule import may still fill in flight attendants); it is only not shown.
      </p>
      <div className="settings-profiles">
        {PROFILE_IDS.map((id) => {
          const profile = PROFILES[id];
          const optional = FORM_FIELDS.filter((f) => isOptional(profile, f));
          if (optional.length === 0) return null;
          return (
            <fieldset key={id} className="settings-subgroup">
              <legend className="settings-item-title">{profile.label}</legend>
              <div className="check-list">
                {optional.map((field) => (
                  <label key={field} className="check">
                    <input
                      type="checkbox"
                      checked={isShown(profile, field, settings)}
                      onChange={(e) => toggle(id, field, e.target.checked)}
                    />
                    <span>{FIELD_LABELS[field]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
    </fieldset>
  );
}

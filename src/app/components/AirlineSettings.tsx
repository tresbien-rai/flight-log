import { useState, type FormEvent } from 'react';
import { STARTER_AIRLINES, type Airline } from '@core/airlines';
import { useAirlines } from '../hooks/useAirlines';

const partnerCodes = (text: string) => [
  ...new Set(
    text
      .toUpperCase()
      .split(/[\s,;/]+/)
      .filter((c) => /^[A-Z0-9]{2}$/.test(c)),
  ),
];

interface Draft {
  /** The ICAO code being edited, or undefined for a new airline. */
  editing?: string;
  icao: string;
  iata: string;
  name: string;
  partners: string;
}

function AirlineForm({
  initial,
  taken,
  onSave,
  onCancel,
}: {
  initial: Draft;
  /** ICAO codes already used by other airlines. */
  taken: ReadonlySet<string>;
  onSave: (airline: Airline) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  function submit(event: FormEvent) {
    event.preventDefault();
    const icao = draft.icao.trim().toUpperCase();
    const iata = draft.iata.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(icao)) return setError('The ICAO code is three letters, e.g. SKW.');
    if (iata && !/^[A-Z0-9]{2}$/.test(iata)) {
      return setError('The IATA code is two letters or digits, e.g. OO or 9E.');
    }
    if (!draft.name.trim()) return setError('Enter the airline’s name.');
    if (icao !== draft.editing && taken.has(icao)) {
      return setError(`${icao} is already in the list; edit that one instead.`);
    }
    const airline: Airline = { icao, name: draft.name.trim() };
    if (iata) airline.iata = iata;
    const partners = partnerCodes(draft.partners);
    if (partners.length > 0) airline.partners = partners;
    onSave(airline);
  }

  return (
    <form className="edit-form settings-card" onSubmit={submit} aria-label="Airline">
      <label className="field">
        Name
        <input
          className="input"
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <div className="settings-row">
        <label className="field">
          ICAO code
          <input
            className="input"
            value={draft.icao}
            maxLength={3}
            autoCapitalize="characters"
            disabled={draft.editing !== undefined}
            onChange={(e) => set({ icao: e.target.value })}
          />
        </label>
        <label className="field">
          IATA code
          <input
            className="input"
            value={draft.iata}
            maxLength={2}
            autoCapitalize="characters"
            onChange={(e) => set({ iata: e.target.value })}
          />
        </label>
      </div>
      <label className="field">
        Flies for (partners’ IATA codes)
        <input
          className="input"
          value={draft.partners}
          placeholder="Empty for a mainline airline"
          autoCapitalize="characters"
          onChange={(e) => set({ partners: e.target.value })}
        />
      </label>
      {error ? (
        <p role="alert" className="typed-error">
          {error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="btn btn-primary">
          Save airline
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * The airlines the app knows: a starter list, with the pilot's additions and corrections on
 * top. Partners change with contracts, so the list is the pilot's to correct.
 */
export function AirlineSettings() {
  const { own, directory, save } = useAirlines();
  const [editing, setEditing] = useState<Draft>();
  const starter = new Map(STARTER_AIRLINES.map((a) => [a.icao, a]));
  const ownCodes = new Set(own.map((a) => a.icao));

  const store = (airline: Airline) => {
    void save([...own.filter((a) => a.icao !== airline.icao), airline]);
    setEditing(undefined);
  };
  const forget = (icao: string) => void save(own.filter((a) => a.icao !== icao));

  return (
    <fieldset className="settings-group">
      <legend className="section-title">Airlines</legend>
      <p className="lede">
        The airlines the app knows, and for a regional airline the partners it flies for. The list
        starts with the main US airlines; partners change with contracts, so check yours and correct
        it here.
      </p>
      <details className="settings-details">
        <summary>
          {directory.all.length} airlines
          {own.length > 0 ? `, ${own.length} added or changed by you` : ''}
        </summary>
        <ul className="settings-list">
          {directory.all.map((a) => {
            const mine = ownCodes.has(a.icao);
            const inStarter = starter.has(a.icao);
            return (
              <li key={a.icao} className="settings-item">
                <div>
                  <p className="settings-item-title">
                    {a.name}{' '}
                    <span className="muted">
                      ({a.icao}
                      {a.iata ? ` / ${a.iata}` : ''})
                    </span>
                    {mine ? (
                      <span className="settings-badge">{inStarter ? 'changed' : 'added'}</span>
                    ) : null}
                  </p>
                  <p className="muted">
                    {a.partners?.length ? `Flies for ${a.partners.join(', ')}` : 'Mainline'}
                  </p>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Edit ${a.name}`}
                    onClick={() =>
                      setEditing({
                        editing: a.icao,
                        icao: a.icao,
                        iata: a.iata ?? '',
                        name: a.name,
                        partners: a.partners?.join(', ') ?? '',
                      })
                    }
                  >
                    Edit
                  </button>
                  {mine ? (
                    <button
                      type="button"
                      className="btn btn-link"
                      aria-label={`${inStarter ? 'Undo changes to' : 'Remove'} ${a.name}`}
                      onClick={() => forget(a.icao)}
                    >
                      {inStarter ? 'Undo changes' : 'Remove'}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </details>
      {editing ? (
        <AirlineForm
          key={editing.editing ?? 'new'}
          initial={editing}
          taken={new Set(directory.all.map((a) => a.icao))}
          onSave={store}
          onCancel={() => setEditing(undefined)}
        />
      ) : (
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => setEditing({ icao: '', iata: '', name: '', partners: '' })}
          >
            Add an airline
          </button>
        </div>
      )}
    </fieldset>
  );
}

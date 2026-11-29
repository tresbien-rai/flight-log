import { useState, type FormEvent } from 'react';
import { partnersOf, type EmploymentPeriod } from '@core/airlines';
import type { OperatingRule, Seat } from '@core/model';
import { useAirlines, useEmployment } from '../hooks/useAirlines';
import { shortDate } from '../lib/format';

const RULE_LABELS: Record<OperatingRule, string> = {
  '121': 'Part 121',
  '135': 'Part 135',
  '91': 'Part 91',
  other: 'Other',
};
const SEAT_LABELS: Record<Seat, string> = { PIC: 'Captain (PIC)', SIC: 'First officer (SIC)' };

const codes = (text: string) => [
  ...new Set(
    text
      .toUpperCase()
      .split(/[\s,;/]+/)
      .filter((c) => /^[A-Z0-9]{2}$/.test(c)),
  ),
];

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `job-${crypto.randomUUID()}`
    : `job-${Date.now().toString(36)}`;

interface Draft {
  id?: string;
  airline: string;
  from: string;
  to: string;
  seat: Seat | '';
  rule: OperatingRule;
  /** The partner codes, as typed. Empty means "the airline's own list". */
  partners: string;
}

const blank: Draft = { airline: '', from: '', to: '', seat: '', rule: '121', partners: '' };

function JobForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: Draft;
  onSave: (period: EmploymentPeriod) => void;
  onCancel: () => void;
}) {
  const { directory } = useAirlines();
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string>();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const airline = directory.byIcao(draft.airline);
  const listed = airline?.partners ?? [];

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.airline) return setError('Choose the airline.');
    if (!draft.from) return setError('Enter the first day of the job.');
    if (draft.to && draft.to < draft.from) {
      return setError('The last day is before the first day.');
    }
    const period: EmploymentPeriod = {
      id: draft.id ?? newId(),
      airline: draft.airline,
      from: draft.from,
      rule: draft.rule,
    };
    if (draft.to) period.to = draft.to;
    if (draft.seat) period.seat = draft.seat;
    const partners = codes(draft.partners);
    const sameAsListed =
      partners.length === listed.length && partners.every((c) => listed.includes(c));
    if (draft.partners.trim() !== '' && !sameAsListed) period.partners = partners;
    onSave(period);
  }

  return (
    <form className="edit-form settings-card" onSubmit={submit} aria-label="Job">
      <label className="field">
        Airline
        <select
          className="input"
          value={draft.airline}
          onChange={(e) => set({ airline: e.target.value, partners: '' })}
        >
          <option value="">Choose…</option>
          {directory.all.map((a) => (
            <option key={a.icao} value={a.icao}>
              {a.name} ({a.icao})
            </option>
          ))}
        </select>
      </label>
      <p className="muted settings-hint">Not listed? Add it under Airlines below first.</p>
      <div className="settings-row">
        <label className="field">
          First day
          <input
            className="input"
            type="date"
            value={draft.from}
            onChange={(e) => set({ from: e.target.value })}
          />
        </label>
        <label className="field">
          Last day
          <input
            className="input"
            type="date"
            value={draft.to}
            onChange={(e) => set({ to: e.target.value })}
          />
        </label>
      </div>
      <p className="muted settings-hint">Leave the last day empty for your present job.</p>
      <div className="settings-row">
        <label className="field">
          Usual seat
          <select
            className="input"
            value={draft.seat}
            onChange={(e) => set({ seat: e.target.value as Seat | '' })}
          >
            <option value="">Not set</option>
            <option value="PIC">{SEAT_LABELS.PIC}</option>
            <option value="SIC">{SEAT_LABELS.SIC}</option>
          </select>
        </label>
        <label className="field">
          Operating rule
          <select
            className="input"
            value={draft.rule}
            onChange={(e) => set({ rule: e.target.value as OperatingRule })}
          >
            {(Object.keys(RULE_LABELS) as OperatingRule[]).map((r) => (
              <option key={r} value={r}>
                {RULE_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        Partners flown for (IATA codes)
        <input
          className="input"
          value={draft.partners}
          placeholder={listed.length > 0 ? listed.join(', ') : 'None: a mainline job'}
          onChange={(e) => set({ partners: e.target.value })}
        />
      </label>
      <p className="muted settings-hint">
        {listed.length > 0
          ? `Leave empty to use ${airline?.name ?? 'the airline'}’s list. Type codes only if this job flew for different partners.`
          : 'A regional job flies under its partners’ flight numbers; list their codes, e.g. DL, UA.'}
      </p>
      {error ? (
        <p role="alert" className="typed-error">
          {error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="btn btn-primary">
          Save job
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * The pilot's employment timeline. The job on a flight's date gives a new entry its operating
 * rule, seat and operator, and turns a partner's flight number into the operating number.
 */
export function EmploymentSettings() {
  const { periods, ready, save } = useEmployment();
  const { directory } = useAirlines();
  const [editing, setEditing] = useState<Draft>();
  const [removing, setRemoving] = useState<string>();

  const draftOf = (p: EmploymentPeriod): Draft => ({
    id: p.id,
    airline: p.airline,
    from: p.from,
    to: p.to ?? '',
    seat: p.seat ?? '',
    rule: p.rule,
    partners: p.partners?.join(', ') ?? '',
  });

  const store = (period: EmploymentPeriod) => {
    const rest = periods.filter((p) => p.id !== period.id);
    void save([...rest, period]);
    setEditing(undefined);
  };

  const overlapping = periods.some((p, i) =>
    periods.some(
      (q, j) => j > i && p.from <= (q.to ?? '9999-12-31') && q.from <= (p.to ?? '9999-12-31'),
    ),
  );

  return (
    <fieldset className="settings-group">
      <legend className="section-title">Employment</legend>
      <p className="lede">
        Your jobs over time. A new entry takes its operating rule and seat from the job on its date,
        and partners’ flight numbers (DL 5123) are stored as the operator’s (SKW 5123, sold as DL).
      </p>
      {ready && periods.length === 0 && !editing ? <p className="muted">No jobs yet.</p> : null}
      <ul className="settings-list">
        {[...periods].reverse().map((p) => {
          const airline = directory.byIcao(p.airline);
          const partners = partnersOf(p, directory);
          return (
            <li key={p.id} className="settings-item">
              <div>
                <p className="settings-item-title">
                  {airline?.name ?? p.airline} <span className="muted">({p.airline})</span>
                </p>
                <p className="muted">
                  {shortDate(p.from)} – {p.to ? shortDate(p.to) : 'present'}
                  {p.seat ? ` · ${SEAT_LABELS[p.seat]}` : ''} · {RULE_LABELS[p.rule]}
                  {partners.length > 0 ? ` · flies for ${partners.join(', ')}` : ''}
                </p>
              </div>
              {removing === p.id ? (
                <div className="actions" role="group" aria-label="Remove this job?">
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => {
                      void save(periods.filter((q) => q.id !== p.id));
                      setRemoving(undefined);
                    }}
                  >
                    Remove
                  </button>
                  <button type="button" className="btn" onClick={() => setRemoving(undefined)}>
                    Keep
                  </button>
                </div>
              ) : (
                <div className="actions">
                  <button type="button" className="btn" onClick={() => setEditing(draftOf(p))}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-link"
                    aria-label={`Remove ${airline?.name ?? p.airline}`}
                    onClick={() => setRemoving(p.id)}
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {overlapping ? (
        <p className="muted">
          Two jobs overlap. On the shared dates the one that started later is used.
        </p>
      ) : null}
      {editing ? (
        <JobForm
          key={editing.id ?? 'new'}
          initial={editing}
          onSave={store}
          onCancel={() => setEditing(undefined)}
        />
      ) : (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setEditing(blank)}>
            Add a job
          </button>
        </div>
      )}
    </fieldset>
  );
}

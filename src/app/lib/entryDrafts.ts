/**
 * Unsaved work on the entry form: what is kept in the store, and when. Pure, so the promise
 * that nothing typed is lost can be tested without the screen. See docs/DESIGN.md §5.
 *
 * A form nobody has typed in is not kept: it would only come back later with an old date.
 */
import type { ProfileId } from '@core/profiles';
import { completeForm, FORM_PROFILES, type FormState } from './entryForm';

/** The earlier leg a new one was started from. */
export interface DraftOrigin {
  after: string;
  as: 'next' | 'return';
}

/** Forms typed in and then left for another kind of entry, by kind. */
export type OtherForms = Partial<Record<ProfileId, FormState>>;

export interface KeptForm {
  state: FormState;
  others: OtherForms;
  /** Set when the form was started by Next leg or Return trip. */
  origin?: DraftOrigin;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The same text for the same form, whatever the order of its parts; blank texts are none. */
const plain = (form: FormState) => {
  const typed = (texts: Record<string, string | undefined>) =>
    Object.entries(texts)
      .filter(([, v]) => v !== undefined && v !== '')
      .sort();
  const parts = { ...form, times: typed(form.times), durations: typed(form.durations) };
  return JSON.stringify(Object.entries(parts).sort(([x], [y]) => (x < y ? -1 : 1)));
};

/** Whether anything differs from the form as it was opened. A form brought back always does. */
export function isTouched(state: FormState, start: FormState | undefined): boolean {
  return start === undefined || plain(state) !== plain(start);
}

/** Leaves the form for another kind: what it goes back to, if that was typed in before. */
export function leaveFor(
  next: ProfileId,
  state: FormState,
  touched: boolean,
  others: OtherForms,
): { back?: FormState; others: OtherForms } {
  const rest: OtherForms = { ...others };
  delete rest[state.profile];
  if (touched) rest[state.profile] = state;
  const back = rest[next];
  delete rest[next];
  return back ? { back, others: rest } : { others: rest };
}

/** The forms left behind once the one on screen is saved or empty, as something to go back to. */
export function remaining(others: OtherForms): KeptForm | undefined {
  const profile = FORM_PROFILES.find((p) => others[p] !== undefined);
  if (!profile) return undefined;
  const rest = { ...others };
  delete rest[profile];
  return { state: others[profile]!, others: rest };
}

/** What to keep of the forms open: null when nothing has been typed. */
export function toKeep(form: KeptForm, touched: boolean): KeptForm | null {
  return touched ? form : (remaining(form.others) ?? null);
}

const isForm = (v: unknown): v is FormState =>
  isRecord(v) && 'profile' in v && FORM_PROFILES.includes(v.profile as ProfileId);

const readOthers = (v: unknown): OtherForms =>
  isRecord(v)
    ? Object.fromEntries(
        Object.entries(v).flatMap(([p, f]) => (isForm(f) ? [[p, completeForm(f)]] : [])),
      )
    : {};

const readOrigin = (v: unknown): DraftOrigin | undefined =>
  isRecord(v) && typeof v.after === 'string' && (v.as === 'next' || v.as === 'return')
    ? { after: v.after, as: v.as }
    : undefined;

/** A kept new entry, or a bare form as kept before other forms and origins were. */
export function readKept(saved: unknown): KeptForm | undefined {
  if (!isRecord(saved)) return undefined;
  if (isForm(saved)) {
    const state = completeForm(saved);
    // PF was a tick then, so unticked did not mean the pilot had said PM.
    return { state: { ...state, pilotFlying: state.pilotFlying || null }, others: {} };
  }
  if (!isForm(saved.state)) return undefined;
  const origin = readOrigin(saved.origin);
  return {
    state: completeForm(saved.state),
    others: readOthers(saved.others),
    ...(origin ? { origin } : {}),
  };
}

/** Unsaved changes to existing entries, by entry id (one `{ id, state }` in older copies). */
export function readKeptEdits(saved: unknown): Record<string, KeptForm> {
  if (!isRecord(saved)) return {};
  if (typeof saved.id === 'string' && isForm(saved.state)) {
    return { [saved.id]: { state: completeForm(saved.state), others: {} } };
  }
  const edits: Record<string, KeptForm> = {};
  for (const [id, value] of Object.entries(saved)) {
    if (isRecord(value) && isForm(value.state)) {
      edits[id] = { state: completeForm(value.state), others: readOthers(value.others) };
    }
  }
  return edits;
}

/** The kept edits with one entry's replaced or taken out; null when none is left. */
export function withKeptEdit(
  edits: Record<string, KeptForm>,
  id: string,
  kept: KeptForm | null,
): Record<string, KeptForm> | null {
  const next = { ...edits };
  delete next[id];
  if (kept) next[id] = kept;
  return Object.keys(next).length > 0 ? next : null;
}

export const sameOrigin = (a: DraftOrigin | undefined, b: DraftOrigin | undefined): boolean =>
  a?.after === b?.after && a?.as === b?.as;

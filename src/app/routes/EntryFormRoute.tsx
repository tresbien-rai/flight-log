import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { CATALOG, type AircraftEdits } from '@core/aircraft';
import { employmentOn, partnersOf } from '@core/airlines';
import type { Airport } from '@core/airports';
import {
  blockMinutes,
  CLOCK_KEYS,
  clockView,
  formatMeter,
  newDraft,
  nextLeg,
  returnTrip,
  type ClockKey,
  type ClockMode,
  type DraftProblem,
} from '@core/entries';
import { formatName } from '@core/importers';
import {
  APPROACH_TYPES,
  ENTRY_MARK_NAMES,
  ENTRY_MARKS,
  INSTRUCTION_LEVEL_NAMES,
  INSTRUCTION_LEVELS,
  totalLandings,
  type ApproachType,
  type CrewRole,
  type DeviceLevel,
  type Entry,
  type EntryEventKind,
  type Seat,
} from '@core/model';
import {
  completeProfileSettings,
  isShown,
  profileFor,
  PROFILES,
  type ProfileId,
} from '@core/profiles';
import { formatHM } from '@core/time';
import { saveEntry, type SaveOutcome } from '@storage/index';
import { FlightNumberText } from '../components/FlightNumberText';
import { useAirlines, useEmployment } from '../hooks/useAirlines';
import { useAirports } from '../hooks/useAirports';
import { useBook } from '../hooks/useBook';
import { bySeverity, SEVERITY_SYMBOL, SEVERITY_WORD } from '../lib/findings';
import { usePreference } from '../hooks/usePreference';
import { useProfileDoc } from '../hooks/useProfileDoc';
import {
  evaluateForm,
  formFromDraft,
  formFromEntry,
  FORM_PROFILES,
  hasForm,
  startingProfile,
  switchableProfiles,
  typedDurationsFor,
  withBlockTotal,
  type FormContext,
  type FormState,
  type LandingCounts,
  type TypedDuration,
} from '../lib/entryForm';
import {
  isTouched,
  leaveFor,
  readKept,
  readKeptEdits,
  remaining,
  sameOrigin,
  toKeep,
  withKeptEdit,
  type DraftOrigin,
  type KeptForm,
  type OtherForms,
} from '../lib/entryDrafts';
import { longDate, plural } from '../lib/format';
import { useStore } from '../store/StoreProvider';
import { useShell } from './shellContext';

/** The unsaved entry, kept so an app the iPad closed comes back with it. */
const DRAFT_SETTING = 'entry.draft';
/** Unsaved changes to existing entries by id, apart from a new entry's draft. */
const EDIT_DRAFT_SETTING = 'entry.editDraft';
const isClockMode = (v: unknown): v is ClockMode => v === 'utc' || v === 'local';

const CLOCK_LABELS: Record<ClockKey, string> = { out: 'Out', off: 'Off', on: 'On', in: 'In' };
const APPROACH_LABELS: Partial<Record<ApproachType, string>> = {
  'LOC-BC': 'LOC BC',
  'RNAV-GPS': 'RNAV (GPS)',
  'RNAV-RNP': 'RNAV (RNP)',
  VISUAL: 'Visual',
  OTHER: 'Other',
};
const approachLabel = (t: ApproachType) => APPROACH_LABELS[t] ?? t;
const QUICK_APPROACHES: ApproachType[] = ['ILS', 'RNAV-GPS', 'VISUAL'];
const DURATION_LABELS: Record<TypedDuration, string> = {
  total: 'Total',
  solo: 'Solo',
  dualGiven: 'Dual given',
  night: 'Night',
  actualInstrument: 'Actual instrument',
  simulatedInstrument: 'Simulated instrument',
  pic: 'PIC',
  sic: 'SIC',
  crossCountry: 'Cross-country',
  simulator: 'Session length',
  dualReceived: 'Dual received',
  groundTraining: 'Session length',
};
const CREW_ROLES: { value: CrewRole; label: string }[] = [
  { value: 'PIC', label: 'Captain (PIC)' },
  { value: 'SIC', label: 'First officer (SIC)' },
  { value: 'observer', label: 'Observer / jumpseat' },
  { value: 'examiner', label: 'Check airman' },
  { value: 'instructor', label: 'Instructor' },
  { value: 'other', label: 'Other' },
];
const METERS = [
  ['hobbs', 'Hobbs', 'hobbsOut', 'hobbsIn'],
  ['tach', 'Tach', 'tachOut', 'tachIn'],
] as const;
const DEVICE_LEVELS: { value: DeviceLevel; label: string }[] = [
  { value: 'FFS', label: 'Full flight simulator (FFS)' },
  { value: 'FTD', label: 'Flight training device (FTD)' },
  { value: 'AATD', label: 'Advanced aviation training device (AATD)' },
  { value: 'BATD', label: 'Basic aviation training device (BATD)' },
];
/** What the profile switch and the title call each kind of entry. */
const PROFILE_NAMES: Partial<Record<ProfileId, { switch: string; title: string }>> = {
  airline: { switch: 'Airline leg', title: 'New airline leg' },
  ga: { switch: 'GA', title: 'New GA flight' },
  instruction: { switch: 'Instruction', title: 'New instruction flight' },
  simulator: { switch: 'Simulator', title: 'New simulator session' },
  ground: { switch: 'Ground', title: 'New ground session' },
};
const EVENT_LABELS: Record<EntryEventKind, string> = {
  'go-around': 'Go-around',
  'missed-approach': 'Missed approach',
};

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const newEntryId = (date: string) =>
  `m-${date}-${
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Date.now().toString(36)
  }`;
const dayMark = (days: number | undefined) =>
  days === undefined || days === 0 ? '' : days > 0 ? ` +${days}` : ` −${-days}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="entry-section" aria-label={title}>
      <h2 className="entry-section-title">{title}</h2>
      {children}
    </section>
  );
}

function FieldError({ problems, field }: { problems: readonly DraftProblem[]; field: string }) {
  // What is not filled in yet is listed beside Save, not marked as a mistake.
  const found = problems.filter((p) => p.field === field && p.needs === undefined);
  if (found.length === 0) return null;
  return (
    <p className="typed-error" id={`${field}-error`}>
      {found.map((p) => p.message).join(' ')}
    </p>
  );
}

function AirportName({
  id,
  airport,
  ident,
}: {
  id: string;
  airport: Airport | undefined;
  ident: string;
}) {
  if (!ident.trim()) return null;
  return (
    <span id={id} className="muted entry-hint">
      {airport ? (airport.name ?? airport.ident) : 'Not a known airport'}
    </span>
  );
}

type Phase =
  | { name: 'editing' }
  | { name: 'saving' }
  | { name: 'saved'; entry: Entry; outcome?: SaveOutcome }
  | { name: 'failed'; message: string };

/**
 * A new entry (an airline leg, typed leg by leg as ACARS reports come in, or a simulator
 * session), or (`/log/<id>/edit`) a change to an entry of My logbook. See docs/DESIGN.md §5. `?after=<entry id>&as=next|return` starts
 * a new leg from an earlier one; the form starts afresh whenever that or the entry changes.
 */
export function EntryFormRoute() {
  const [params] = useSearchParams();
  const { id } = useParams();
  return <EntryForm key={`${id ?? 'new'}?${params.toString()}`} editId={id} />;
}

function EntryForm({ editId }: { editId?: string }) {
  const store = useStore();
  const navigate = useNavigate();
  const { prefs, selectBook } = useShell();
  const [params] = useSearchParams();
  const after = params.get('after') ?? undefined;
  const as = params.get('as') === 'return' ? 'return' : 'next';

  const book = useBook('main');
  const airportsState = useAirports();
  const { periods: employment, ready: employmentReady } = useEmployment();
  const { directory: airlines } = useAirlines();
  const { value: profileSettings } = useProfileDoc('profileSettings', completeProfileSettings);
  const [clockMode, setClockMode] = usePreference(
    'entry.clockMode.airline',
    'utc' as ClockMode,
    isClockMode,
  );

  const logbook = book.state.status === 'ready' ? book.state.value : undefined;
  const airports = airportsState.status === 'ready' ? airportsState.airports : undefined;
  const ctx: FormContext = useMemo(
    () => ({ airports, logbook, employment, airlines }),
    [airports, logbook, employment, airlines],
  );
  // An edit waits for the airport table too: what the form works out depends on it.
  const loaded =
    (book.state.status === 'ready' || book.state.status === 'missing') &&
    employmentReady &&
    (editId === undefined || airportsState.status !== 'loading');
  const editing = editId === undefined ? undefined : logbook?.entries.find((e) => e.id === editId);
  const editable = editing !== undefined && editing.deletedAt === undefined && hasForm(editing);

  const [state, setState] = useState<FormState>();
  /** The form as it was opened; undefined for one brought back, which was typed in before. */
  const [start, setStart] = useState<FormState>();
  /** Forms typed in, then left for another kind of entry. */
  const [others, setOthers] = useState<OtherForms>({});
  const [origin, setOrigin] = useState<DraftOrigin>();
  /** An unfinished entry in the way of the next leg asked for: the pilot decides. */
  const [unfinished, setUnfinished] = useState<KeptForm>();
  const [restored, setRestored] = useState(false);
  const [phase, setPhase] = useState<Phase>({ name: 'editing' });
  const [confirmType, setConfirmType] = useState(false);
  /** The field being typed in: what is wrong with a half-typed value is not said yet. */
  const [active, setActive] = useState<string>();
  const [showFindings, setShowFindings] = useState(false);
  const [ids] = useState(() => ({ newId: newEntryId(todayIso()) }));
  const started = useRef(false);
  /** Unsaved changes to every entry being edited, as the store has them. */
  const keptEdits = useRef<Record<string, KeptForm>>({});
  /** Writes what has been typed since the last write. */
  const pending = useRef<() => void>(undefined);

  /** Shows a form, dropping whatever was on screen. */
  const open = useCallback(
    (next: FormState, how: { start?: FormState; others?: OtherForms; restored?: boolean }) => {
      setConfirmType(false);
      setState(next);
      setStart(how.start);
      setOthers(how.others ?? {});
      setRestored(how.restored ?? false);
    },
    [],
  );

  /** The form a new entry starts with: from the leg before, or blank. */
  const freshForm = useCallback(
    (profile?: ProfileId, onDate?: string) => {
      const previous = after ? logbook?.entries.find((e) => e.id === after) : undefined;
      const date = onDate ?? previous?.date ?? todayIso();
      const draft =
        previous && profile === undefined
          ? as === 'return'
            ? returnTrip(previous)
            : nextLeg(previous)
          : newDraft(
              profile ?? startingProfile(employment, date),
              date,
              employmentOn(employment, date),
            );
      return formFromDraft(draft, ctx, { clockMode });
    },
    [after, as, logbook, employment, ctx, clockMode],
  );

  // Start once everything the form needs is loaded: a saved draft, an earlier leg, or blank.
  useEffect(() => {
    if (!loaded || started.current) return;
    if (editId !== undefined) {
      if (!editing || !editable) return;
      started.current = true;
      const asStored = () => {
        const form = formFromEntry(editing, ctx, { clockMode });
        open(form, { start: form });
      };
      void store.getSetting<unknown>(EDIT_DRAFT_SETTING).then((saved) => {
        keptEdits.current = readKeptEdits(saved);
        const kept = keptEdits.current[editId];
        // Kept changes stand only while the entry is as it was when they were made.
        if (
          kept?.state.editing &&
          JSON.stringify(kept.state.editing.entry) === JSON.stringify(editing)
        ) {
          open(kept.state, { others: kept.others, restored: true });
        } else asStored();
      }, asStored);
      return;
    }
    started.current = true;
    const from: DraftOrigin | undefined =
      after && logbook?.entries.some((e) => e.id === after) ? { after, as } : undefined;
    const fresh = () => {
      const form = freshForm();
      setOrigin(from);
      open(form, { start: form });
    };
    void store.getSetting<unknown>(DRAFT_SETTING).then((saved) => {
      const kept = readKept(saved);
      // A form kept by an older version though nothing was typed in it.
      const blank =
        kept &&
        !kept.origin &&
        Object.keys(kept.others).length === 0 &&
        !isTouched(
          kept.state,
          formFromDraft(
            newDraft(
              kept.state.profile,
              kept.state.date,
              employmentOn(employment, kept.state.date),
            ),
            ctx,
            { clockMode: kept.state.clockMode },
          ),
        );
      if (!kept || blank) fresh();
      else if (from && !sameOrigin(from, kept.origin)) setUnfinished(kept);
      else {
        setOrigin(kept.origin);
        open(kept.state, { others: kept.others, restored: true });
      }
    }, fresh);
  }, [
    loaded,
    after,
    as,
    logbook,
    employment,
    ctx,
    clockMode,
    store,
    editId,
    editing,
    editable,
    open,
    freshForm,
  ]);

  /** Whether the form on screen holds anything to lose. */
  const touched =
    state !== undefined &&
    (isTouched(state, start) ||
      (state.editing !== undefined && state.profile !== profileFor(state.editing.entry)));

  // Keep the unsaved entry, a moment after each change.
  useEffect(() => {
    if (!state || phase.name === 'saved' || phase.name === 'saving') {
      pending.current = undefined;
      return;
    }
    const kept = toKeep({ state, others, ...(origin ? { origin } : {}) }, touched);
    const write = () => {
      pending.current = undefined;
      if (editId === undefined) {
        store.setSetting(DRAFT_SETTING, kept).catch(() => undefined);
      } else {
        const edits = withKeptEdit(keptEdits.current, editId, touched ? kept : null);
        keptEdits.current = edits ?? {};
        store.setSetting(EDIT_DRAFT_SETTING, edits).catch(() => undefined);
      }
    };
    pending.current = write;
    const timer = setTimeout(write, 400);
    return () => clearTimeout(timer);
  }, [state, others, origin, touched, phase.name, store, editId]);

  // Leaving the form or the app writes at once: the moment after the last change may not come.
  useEffect(() => {
    const flush = () => pending.current?.();
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  const update = useCallback((patch: Partial<FormState>) => {
    setState((s) => (s ? { ...s, ...patch } : s));
    setPhase((p) => (p.name === 'failed' ? { name: 'editing' } : p));
  }, []);

  const evaluation = useMemo(
    () =>
      state
        ? evaluateForm(state, ctx, { now: new Date().toISOString(), newId: ids.newId })
        : undefined,
    [state, ctx, ids.newId],
  );

  if (loaded && editId !== undefined && !editable) {
    const why = !editing
      ? 'That entry is not in My logbook.'
      : editing.deletedAt !== undefined
        ? 'That entry has been deleted.'
        : 'This entry cannot be edited here.';
    return (
      <div className="screen">
        <div className="screen-inner">
          <h1 className="screen-title">Edit entry</h1>
          <p>{why}</p>
          <div className="actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                void navigate(editing ? `/entry/${encodeURIComponent(editing.id)}` : '/')
              }
            >
              {editing ? 'Back to the entry' : 'Open My logbook'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (unfinished) {
    const u = unfinished.state;
    const route = [u.from, u.to]
      .filter((x) => x.trim())
      .join('–')
      .toUpperCase();
    return (
      <div className="screen">
        <div className="screen-inner">
          <h1 className="screen-title">You have an unfinished entry</h1>
          <p>
            {[
              PROFILE_NAMES[u.profile]?.switch ?? PROFILES[u.profile].label,
              longDate(u.date),
              route,
              u.flightNumber.trim(),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="muted">
            Finish it before starting the {as === 'return' ? 'return trip' : 'next one'}, or discard
            it.
          </p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void navigate('/log/new')}
            >
              Finish it
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                const form = freshForm();
                setOrigin(after ? { after, as } : undefined);
                open(form, { start: form });
                setUnfinished(undefined);
              }}
            >
              {`Discard it and start the ${as === 'return' ? 'return trip' : 'next one'}`}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!loaded || !state || !evaluation) {
    return (
      <div className="screen">
        <div className="screen-inner">
          <p className="muted">Loading…</p>
        </div>
      </div>
    );
  }

  const profile = PROFILES[state.profile];
  const isFlight = profile.kind === 'flight';
  const isSimulator = profile.kind === 'simulator';
  const isInstruction = state.profile === 'instruction';
  /** A session's length: simulator time, or ground training. */
  const lengthField = isSimulator ? 'simulator' : 'groundTraining';
  const loggedFields = typedDurationsFor(state.profile).filter((f) => f !== lengthField);
  const shows = (field: Parameters<typeof isShown>[1]) => isShown(profile, field, profileSettings);
  const problems = evaluation.problems;
  const fromAirport = state.from ? airports?.(state.from) : undefined;
  const toAirport = state.to ? airports?.(state.to) : undefined;
  const job = employmentOn(employment, state.date);
  const partners = job ? partnersOf(job, airlines) : [];
  const finished = evaluation.finished.ok ? evaluation.finished : undefined;
  const preview = finished?.entry;
  const typeIds = [
    ...new Set([...(logbook?.aircraftTypes.map((t) => t.id) ?? []), ...CATALOG.map((t) => t.id)]),
  ].sort();
  const tails = [
    ...new Set(logbook?.airframes.flatMap((f) => f.registrations.map((r) => r.value)) ?? []),
  ].sort();
  const deviceNames = [...new Set(logbook?.devices.map((d) => d.name) ?? [])].sort();
  const deviceName = (id: string | undefined) =>
    logbook?.devices.find((d) => d.id === id)?.name ??
    (evaluation.newDevice?.id === id ? evaluation.newDevice?.name : undefined) ??
    id?.replace(/^dev:/, '');
  /** One line saying what was saved. */
  const summaryOf = (e: Entry) =>
    e.kind === 'simulator'
      ? `${longDate(e.date)} · ${deviceName(e.deviceId) ?? 'Simulator'} · ${formatHM(e.durations.simulator)}`
      : e.kind === 'ground'
        ? `${longDate(e.date)} · Ground training · ${formatHM(e.durations.groundTraining)}`
        : `${longDate(e.date)} · ${e.from}–${e.to} · ${formatHM(e.durations.total)}`;
  /**
   * An edited flight taken to another flight profile: its rule changes, and its dual given
   * (all of it on the instruction form, none elsewhere), and the form starts again from the
   * entry. Going back to a profile gives its form as it was left.
   */
  const withProfile = (next: ProfileId) => {
    if (!editing || next === state.profile) return;
    const left = leaveFor(next, state, isTouched(state, start), others);
    if (left.back) {
      open(left.back, { others: left.others });
      return;
    }
    let moved: Entry = editing;
    if (next !== profileFor(editing)) {
      const rule =
        next === 'airline'
          ? job?.rule === '121' || job?.rule === '135'
            ? job.rule
            : '121'
          : (PROFILES[next].rule ?? editing.rule);
      // An instruction flight is one with dual given: the whole flight, until typed otherwise.
      const d = editing.durations;
      moved = {
        ...editing,
        rule,
        durations: { ...d, dualGiven: next === 'instruction' ? d.total : 0 },
      };
      if (next !== 'instruction') delete moved.instructionLevels;
    }
    const opened = formFromEntry(moved, ctx, { clockMode });
    const form =
      moved === editing
        ? opened
        : { ...opened, editing: { entry: editing, loaded: opened.editing!.loaded } };
    open(form, { start: form, others: left.others });
  };
  /**
   * A new entry of another kind: the date stays, the rest starts afresh, or as it was left if
   * that kind was typed in before.
   */
  const switchTo = (next: ProfileId) => {
    if (next === state.profile) return;
    const left = leaveFor(next, state, touched, others);
    if (left.back) open({ ...left.back, date: state.date }, { others: left.others });
    else {
      const form = freshForm(next, state.date);
      open(form, { start: form, others: left.others });
    }
  };
  const leftNames = FORM_PROFILES.filter((p) => others[p] !== undefined).map(
    (p) => PROFILE_NAMES[p]?.switch ?? PROFILES[p].label,
  );
  const people = (logbook?.people ?? []).map((p) =>
    p.familyName !== undefined
      ? formatName({ given: p.givenName ?? '', family: p.familyName }, prefs.nameOrder)
      : p.name,
  );
  const needsConfirm = evaluation.typeChange !== undefined && !confirmType;
  // Until the airport table is in, airports would read as unknown: wait rather than mislead.
  const waitingForAirports = isFlight && airportsState.status === 'loading';
  const halfTyped = (field: string) =>
    (field === active &&
      CLOCK_KEYS.some((k) => k === field && (state.times[k] ?? '').replace(':', '').length < 4)) ||
    (active === 'tail' && field === 'typeId') ||
    (active === 'device' && field === 'deviceLevel');
  const shownProblems = waitingForAirports ? [] : problems.filter((p) => !halfTyped(p.field));
  const needs = [...new Set(shownProblems.flatMap((p) => p.needs ?? []))];
  const mistakes = shownProblems.filter((p) => p.needs === undefined);
  const typing = (field: string) => ({
    onFocus: () => setActive(field),
    onBlur: () => setActive((a) => (a === field ? undefined : a)),
  });
  /** The times are out of order or unreadable: a block time from them would mislead. */
  const timesWrong = problems.some(
    (p) => p.needs === undefined && CLOCK_KEYS.some((k) => k === p.field),
  );
  const findings = waitingForAirports ? [] : bySeverity(evaluation.findings);
  const topFinding = findings[0];
  const canSave =
    phase.name !== 'saving' &&
    !waitingForAirports &&
    evaluation.finished.ok &&
    problems.length === 0 &&
    !needsConfirm &&
    !evaluation.unchanged;
  // An edited entry's typed total that the block times disagree with, and the edit using them.
  const blockFix = withBlockTotal(state);
  const block = preview ? blockMinutes(preview) : undefined;
  const typedTotal =
    profile.totalFrom === 'block' &&
    blockFix &&
    block !== undefined &&
    preview?.durations.total !== block;
  const typesTotal = loggedFields.includes('total');
  const showsFlightNumber = shows('flightNumber') || state.flightNumber.trim() !== '';
  const showsTimes =
    shows('blockTimes') || CLOCK_KEYS.some((k) => (state.times[k] ?? '').trim() !== '');
  const showsMeters = METERS.some(
    ([meter, , outKey, inKey]) => shows(meter) || state[outKey] || state[inKey],
  );
  const showsSeat = shows('seat') || (state.seat !== '' && state.seat !== profile.seat);
  const showsPassengerCount =
    isFlight && (shows('passengerCount') || state.passengerCount.trim() !== '');
  const showsMarks = profile.kind !== 'ground' && (shows('marks') || state.marks.length > 0);
  const landingsNow: LandingCounts = {
    dayTakeoffs: preview?.dayTakeoffs ?? 0,
    nightTakeoffs: preview?.nightTakeoffs ?? 0,
    dayFullStop: preview?.landings.dayFullStop ?? 0,
    nightFullStop: preview?.landings.nightFullStop ?? 0,
    dayTouchAndGo: preview?.landings.dayTouchAndGo ?? 0,
    nightTouchAndGo: preview?.landings.nightTouchAndGo ?? 0,
  };

  const setTime = (key: ClockKey, text: string) =>
    update({ times: { ...state.times, [key]: text } });
  const setMode = (mode: ClockMode) => {
    setClockMode(mode);
    update({ clockMode: mode });
  };
  const setLandings = (patch: Partial<LandingCounts>) => {
    const base: LandingCounts = state.landings ?? landingsNow;
    update({ landings: { ...base, ...patch } });
  };

  async function dropKeptEdit(id: string) {
    pending.current = undefined;
    const edits = withKeptEdit(keptEdits.current, id, null);
    keptEdits.current = edits ?? {};
    await store.setSetting(EDIT_DRAFT_SETTING, edits);
  }

  async function save() {
    if (!evaluation?.finished.ok) return;
    setPhase({ name: 'saving' });
    const now = new Date().toISOString();
    try {
      if (evaluation.newAirframe || evaluation.typeChange || evaluation.newDevice) {
        const edits: AircraftEdits = await store.loadAircraftEdits();
        const next: AircraftEdits = {
          ...edits,
          added: { ...edits.added },
          airframes: { ...edits.airframes },
          addedDevices: { ...edits.addedDevices },
        };
        if (evaluation.newAirframe) next.added[evaluation.newAirframe.id] = evaluation.newAirframe;
        if (evaluation.newDevice) {
          next.addedDevices[evaluation.newDevice.id] = evaluation.newDevice;
        }
        if (evaluation.typeChange) {
          const id = evaluation.typeChange.airframeId;
          next.airframes[id] = {
            ...next.airframes[id],
            configurations: evaluation.typeChange.configurations,
          };
        }
        await store.saveAircraftEdits(next);
      }
      const entry = {
        ...evaluation.finished.entry,
        updatedAt: now,
        createdAt: evaluation.finished.entry.createdAt,
      };
      const outcome = await saveEntry(store, entry, now, evaluation.newPeople);
      if (editId === undefined) {
        // A form of another kind typed in and left is still there to finish.
        await store.setSetting(DRAFT_SETTING, remaining(others) ?? null);
      } else await dropKeptEdit(editId);
      selectBook('main');
      setPhase({ name: 'saved', entry, outcome });
    } catch (error) {
      setPhase({ name: 'failed', message: error instanceof Error ? error.message : String(error) });
    }
  }

  if (phase.name === 'saved' && editId !== undefined) {
    const e = phase.entry;
    const said =
      phase.outcome?.kind === 'corrected'
        ? 'Your correction is kept apart from the imported entry, so rebuilding My logbook keeps it.'
        : phase.outcome?.kind === 'reverted'
          ? 'The entry is back as it was imported: your earlier correction is removed.'
          : undefined;
    return (
      <div className="screen">
        <div className="screen-inner">
          <div className="outcome outcome--ok" role="status">
            <p className="outcome-title">Changes saved</p>
            <p>{summaryOf(e)}</p>
            {said ? <p>{said}</p> : null}
            <div className="actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void navigate(`/entry/${encodeURIComponent(e.id)}`)}
              >
                Back to the entry
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (phase.name === 'saved' && phase.entry.kind !== 'flight') {
    const e = phase.entry;
    return (
      <div className="screen">
        <div className="screen-inner">
          <div className="outcome outcome--ok" role="status">
            <p className="outcome-title">Saved to My logbook</p>
            <p>{summaryOf(e)}</p>
            <div className="actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  void navigate(`/log/new?after=${encodeURIComponent(e.id)}&as=next`, {
                    replace: true,
                  })
                }
              >
                Another session
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void navigate(`/entry/${encodeURIComponent(e.id)}`)}
              >
                Show in my logbook
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (phase.name === 'saved') {
    const e = phase.entry;
    return (
      <div className="screen">
        <div className="screen-inner">
          <div className="outcome outcome--ok" role="status">
            <p className="outcome-title">Saved to My logbook</p>
            <p>
              {longDate(e.date)} · {e.from}–{e.to}
              {e.flightNumber ? (
                <>
                  {' · '}
                  <FlightNumberText
                    flightNumber={e.flightNumber}
                    marketingCarrier={e.marketingCarrier}
                    spacing={prefs.flightNumberStyle}
                    marketingStyle={prefs.marketingStyle}
                  />
                </>
              ) : null}{' '}
              · {formatHM(e.durations.total)}
            </p>
            <div className="actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  void navigate(`/log/new?after=${encodeURIComponent(e.id)}&as=next`, {
                    replace: true,
                  })
                }
              >
                Next leg
              </button>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void navigate(`/log/new?after=${encodeURIComponent(e.id)}&as=return`, {
                    replace: true,
                  })
                }
              >
                Return trip
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void navigate(`/entry/${encodeURIComponent(e.id)}`)}
              >
                Show in my logbook
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="screen entry-screen">
      <div className="screen-inner entry-form">
        <h1 className="screen-title">
          {editing
            ? 'Edit entry'
            : after
              ? !isFlight
                ? 'Next session'
                : as === 'return'
                  ? 'Return trip'
                  : 'Next leg'
              : (PROFILE_NAMES[state.profile]?.title ?? 'New entry')}
        </h1>
        {!editing && !after ? (
          <div className="segmented entry-profile" role="radiogroup" aria-label="Kind of entry">
            {FORM_PROFILES.map((p) => (
              <label key={p} className={`segment${state.profile === p ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="profile"
                  checked={state.profile === p}
                  onChange={() => switchTo(p)}
                />
                {PROFILE_NAMES[p]?.switch ?? PROFILES[p].label}
              </label>
            ))}
          </div>
        ) : null}
        {editing && switchableProfiles(state.profile).length > 1 ? (
          <div className="segmented entry-profile" role="radiogroup" aria-label="Kind of flight">
            {switchableProfiles(state.profile).map((p) => (
              <label key={p} className={`segment${state.profile === p ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="profile"
                  checked={state.profile === p}
                  onChange={() => withProfile(p)}
                />
                {PROFILE_NAMES[p]?.switch ?? PROFILES[p].label}
              </label>
            ))}
          </div>
        ) : null}
        {editing ? (
          <p className="muted">
            {longDate(editing.date)}
            {editing.source.kind === 'import'
              ? ' · Imported: your changes are kept as a correction, apart from the import.'
              : ''}
          </p>
        ) : null}
        {restored && editing ? (
          <p className="muted">
            Your unsaved changes are back.{' '}
            <button
              type="button"
              className="btn btn-link"
              onClick={() => {
                const form = formFromEntry(editing, ctx, { clockMode });
                open(form, { start: form });
              }}
            >
              Discard them
            </button>
          </p>
        ) : null}
        {restored && !editing ? (
          <p className="muted">
            Your unsaved entry is back
            {state.date && state.date !== todayIso() ? `, dated ${longDate(state.date)}` : ''}.{' '}
            <button
              type="button"
              className="btn btn-link"
              onClick={() => {
                const form = after ? freshForm() : freshForm(state.profile, todayIso());
                open(form, { start: form, others });
              }}
            >
              Start over
            </button>
          </p>
        ) : null}
        {leftNames.length > 0 ? (
          <p className="muted">
            What you typed under {leftNames.join(' and ')} is kept: switch back to see it.
          </p>
        ) : null}
        {employment.length === 0 && state.profile === 'airline' ? (
          <p className="muted">
            Tip: add your job in Settings → Employment, and the flight number, rule and seat fill in
            for you.
          </p>
        ) : null}

        {isFlight ? (
          <>
            <Section title="Flight">
              <div className="entry-grid">
                <label className="field">
                  Date (local, at departure)
                  <input
                    className="input"
                    type="date"
                    value={state.date}
                    onChange={(e) => update({ date: e.target.value })}
                  />
                </label>
                {showsFlightNumber ? (
                  <div className="entry-field">
                    <label className="field">
                      Flight number
                      <input
                        className="input"
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder={job ? '5123' : 'SKW5123'}
                        value={state.flightNumber}
                        aria-describedby="flightNumber-error"
                        onChange={(e) => update({ flightNumber: e.target.value })}
                      />
                    </label>
                    <FieldError problems={shownProblems} field="flightNumber" />
                  </div>
                ) : null}
                {showsFlightNumber && partners.length > 0 ? (
                  <label className="field">
                    Sold as
                    <select
                      className="input"
                      value={state.partner}
                      onChange={(e) => update({ partner: e.target.value })}
                    >
                      <option value="">{job?.airline ?? 'Own'} only</option>
                      {partners.map((p) => (
                        <option key={p} value={p}>
                          {airlines.byIata(p)?.name ?? p} ({p})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              {preview?.flightNumber ? (
                <p className="muted entry-hint">
                  Logged as{' '}
                  <FlightNumberText
                    flightNumber={preview.flightNumber}
                    marketingCarrier={preview.marketingCarrier}
                    spacing={prefs.flightNumberStyle}
                    marketingStyle={prefs.marketingStyle}
                  />
                </p>
              ) : null}
              <div className="entry-grid">
                <label className="field">
                  Tail
                  <input
                    className="input"
                    list="entry-tails"
                    autoCapitalize="characters"
                    autoComplete="off"
                    {...typing('tail')}
                    value={state.tail}
                    onChange={(e) => {
                      setConfirmType(false);
                      update({ tail: e.target.value, typeId: '' });
                    }}
                  />
                  <datalist id="entry-tails">
                    {tails.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </label>
                <div className="entry-field">
                  <label className="field">
                    Type
                    <select
                      aria-describedby="typeId-error"
                      className="input"
                      value={state.typeId || evaluation.currentType || ''}
                      onChange={(e) => {
                        setConfirmType(false);
                        update({
                          typeId: e.target.value === evaluation.currentType ? '' : e.target.value,
                        });
                      }}
                    >
                      <option value="">Choose…</option>
                      {typeIds.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  {evaluation.problems.some((p) => p.field === 'typeId') && !halfTyped('typeId') ? (
                    <p className="muted entry-hint" id="typeId-error">
                      {state.tail.trim().toUpperCase()} is new: choose its type.
                    </p>
                  ) : null}
                </div>
              </div>
              {evaluation.newAirframe ? (
                <p className="muted entry-hint">
                  {evaluation.newAirframe.registrations[0]?.value} is new; it is added to your
                  aircraft when you save.
                </p>
              ) : null}
              {evaluation.typeChange ? (
                <label className="check entry-confirm">
                  <input
                    type="checkbox"
                    checked={confirmType}
                    onChange={(e) => setConfirmType(e.target.checked)}
                  />
                  <span>
                    {state.tail.toUpperCase()} was a{' '}
                    {evaluation.typeChange.before ?? 'different type'}. Record it as a{' '}
                    {evaluation.typeChange.after} from {longDate(state.date)} on.
                  </span>
                </label>
              ) : null}
              <div className="entry-grid">
                <div className="entry-field">
                  <label className="field">
                    From
                    <input
                      aria-describedby="from-hint"
                      className="input"
                      autoCapitalize="characters"
                      autoComplete="off"
                      value={state.from}
                      onChange={(e) => update({ from: e.target.value })}
                    />
                  </label>
                  <AirportName id="from-hint" airport={fromAirport} ident={state.from} />
                </div>
                <div className="entry-field">
                  <label className="field">
                    To
                    <input
                      aria-describedby="to-hint"
                      className="input"
                      autoCapitalize="characters"
                      autoComplete="off"
                      value={state.to}
                      onChange={(e) => update({ to: e.target.value })}
                    />
                  </label>
                  <AirportName id="to-hint" airport={toAirport} ident={state.to} />
                </div>
              </div>
              {shows('route') ? (
                <label className="field">
                  Route
                  <input
                    className="input"
                    value={state.route}
                    onChange={(e) => update({ route: e.target.value })}
                  />
                </label>
              ) : null}
            </Section>

            {showsTimes || showsMeters ? (
              <Section title="Times">
                {showsTimes ? (
                  <>
                    <div className="segmented" role="radiogroup" aria-label="Times are typed in">
                      {(['utc', 'local'] as const).map((m) => (
                        <label
                          key={m}
                          className={`segment${state.clockMode === m ? ' is-on' : ''}`}
                        >
                          <input
                            type="radio"
                            name="clock-mode"
                            checked={state.clockMode === m}
                            onChange={() => setMode(m)}
                          />
                          {m === 'utc' ? 'UTC' : 'Local'}
                        </label>
                      ))}
                    </div>
                    <div className="entry-times">
                      {CLOCK_KEYS.map((key) => {
                        const instant =
                          preview?.[key] ?? (evaluation.draft.fields[key] as string | undefined);
                        const tz =
                          key === 'out' || key === 'off'
                            ? fromAirport?.tz
                            : (toAirport ?? fromAirport)?.tz;
                        const view = instant ? clockView(instant, state.date, tz) : undefined;
                        const other =
                          view && state.clockMode === 'utc'
                            ? view.local
                              ? `${view.local} local${dayMark(view.localDay)}`
                              : undefined
                            : view
                              ? `${view.utc}Z${dayMark(view.utcDay)}`
                              : undefined;
                        return (
                          <div key={key} className="entry-field entry-time">
                            <label className="field">
                              {CLOCK_LABELS[key]}
                              <input
                                aria-describedby={`${key}-other ${key}-error`}
                                className="input"
                                inputMode="numeric"
                                autoComplete="off"
                                maxLength={5}
                                {...typing(key)}
                                placeholder={state.clockMode === 'utc' ? 'hhmm Z' : 'hhmm'}
                                value={state.times[key] ?? ''}
                                onChange={(e) => setTime(key, e.target.value)}
                              />
                            </label>
                            <span id={`${key}-other`} className="muted entry-hint">
                              {other ?? ' '}
                            </span>
                            <FieldError problems={shownProblems} field={key} />
                          </div>
                        );
                      })}
                    </div>
                    {preview && block !== undefined && !timesWrong ? (
                      <p className="entry-hint">
                        Block {formatHM(block)}
                        {preview.date !== state.date
                          ? ` · dated ${longDate(preview.date)} (local at departure)`
                          : ''}
                      </p>
                    ) : null}
                  </>
                ) : null}
                {METERS.filter(
                  ([meter, , outKey, inKey]) => shows(meter) || state[outKey] || state[inKey],
                ).map(([meter, label, outKey, inKey]) => {
                  const offered = evaluation.previous[inKey];
                  const out = preview?.[outKey];
                  const end = preview?.[inKey];
                  return (
                    <div key={meter}>
                      <div className="entry-grid">
                        {(
                          [
                            [outKey, `${label} out`, offered],
                            [inKey, `${label} in`, undefined],
                          ] as const
                        ).map(([key, text, placeholder]) => (
                          <div key={key} className="entry-field">
                            <label className="field">
                              {text}
                              <input
                                aria-describedby={`${key}-error`}
                                className="input"
                                inputMode="decimal"
                                autoComplete="off"
                                placeholder={
                                  placeholder === undefined ? '1234.5' : formatMeter(placeholder)
                                }
                                value={state[key]}
                                onChange={(e) => update({ [key]: e.target.value })}
                              />
                            </label>
                            <FieldError problems={shownProblems} field={key} />
                          </div>
                        ))}
                      </div>
                      {out !== undefined && end !== undefined && end >= out ? (
                        <p className="entry-hint">
                          {label} {formatMeter(end - out)} ({formatHM((end - out) * 6)})
                          {offered !== undefined && !state[outKey].trim()
                            ? `, from ${formatMeter(offered)}, where the last flight ended`
                            : ''}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </Section>
            ) : null}

            <Section title="Flying">
              {showsSeat || shows('pilotFlying') ? (
                <div className="entry-grid">
                  {showsSeat ? (
                    <div className="segmented" role="radiogroup" aria-label="Seat">
                      {(['PIC', 'SIC'] as Seat[]).map((s) => (
                        <label key={s} className={`segment${state.seat === s ? ' is-on' : ''}`}>
                          <input
                            type="radio"
                            name="seat"
                            checked={state.seat === s}
                            onChange={() => update({ seat: s })}
                          />
                          {s === 'PIC' ? 'Captain (PIC)' : 'First officer (SIC)'}
                        </label>
                      ))}
                    </div>
                  ) : null}
                  {shows('pilotFlying') ? (
                    <div className="segmented" role="radiogroup" aria-label="Your role">
                      {([true, false] as const).map((pf) => (
                        <label
                          key={String(pf)}
                          className={`segment${state.pilotFlying === pf ? ' is-on' : ''}`}
                        >
                          <input
                            type="radio"
                            name="pilot-flying"
                            checked={state.pilotFlying === pf}
                            onChange={() => update({ pilotFlying: pf, landings: null })}
                          />
                          {pf ? 'Pilot flying' : 'Pilot monitoring'}
                        </label>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {state.landings === null && profile.pilotFlyingSetsLandings ? (
                !preview && state.pilotFlying === null ? null : (
                  <p className="entry-hint">
                    {preview
                      ? totalLandings(preview.landings) +
                          preview.dayTakeoffs +
                          preview.nightTakeoffs ===
                        0
                        ? `No takeoffs or landings${state.pilotFlying === false ? ' (pilot monitoring)' : ''}.`
                        : `${preview.nightTakeoffs ? 'Night' : 'Day'} takeoff and ${preview.landings.nightFullStop ? 'night' : 'day'} landing, worked out from the times.`
                      : state.pilotFlying
                        ? 'The takeoff and landing are worked out from the times and airports.'
                        : 'No takeoffs or landings (pilot monitoring).'}{' '}
                    <button type="button" className="btn btn-link" onClick={() => setLandings({})}>
                      Change
                    </button>
                  </p>
                )
              ) : (
                <div className="entry-counts">
                  {(
                    [
                      ['dayTakeoffs', 'Day takeoffs'],
                      ['nightTakeoffs', 'Night takeoffs'],
                      ['dayFullStop', 'Day landings'],
                      ['nightFullStop', 'Night landings'],
                      ['dayTouchAndGo', 'Day touch-and-goes'],
                      ['nightTouchAndGo', 'Night touch-and-goes'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="field">
                      {label}
                      <input
                        className="input"
                        type="number"
                        min={0}
                        inputMode="numeric"
                        value={state.landings?.[key] ?? landingsNow[key]}
                        onChange={(e) =>
                          setLandings({ [key]: Math.max(0, Number(e.target.value) || 0) })
                        }
                      />
                    </label>
                  ))}
                  {profile.pilotFlyingSetsLandings ? (
                    <button
                      type="button"
                      className="btn btn-link"
                      onClick={() => update({ landings: null })}
                    >
                      Work them out again
                    </button>
                  ) : null}
                </div>
              )}
              <FieldError problems={shownProblems} field="takeoffsLandings" />
            </Section>
          </>
        ) : (
          <Section title="Session">
            <div className="entry-grid">
              <label className="field">
                Date
                <input
                  className="input"
                  type="date"
                  value={state.date}
                  onChange={(e) => update({ date: e.target.value })}
                />
              </label>
              {isSimulator ? (
                <div className="entry-field">
                  <label className="field">
                    Device
                    <input
                      className="input"
                      list="entry-devices"
                      autoComplete="off"
                      aria-describedby="device-hint"
                      {...typing('device')}
                      value={state.device}
                      onChange={(e) =>
                        update({ device: e.target.value, deviceLevel: '', deviceType: '' })
                      }
                    />
                    <datalist id="entry-devices">
                      {deviceNames.map((d) => (
                        <option key={d} value={d} />
                      ))}
                    </datalist>
                  </label>
                  <span id="device-hint" className="muted entry-hint">
                    {evaluation.device
                      ? [
                          evaluation.device.level,
                          evaluation.device.represents
                            ? `represents ${evaluation.device.represents}`
                            : undefined,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : ' '}
                  </span>
                </div>
              ) : null}
              <div className="entry-field">
                <label className="field">
                  {DURATION_LABELS[lengthField]}
                  <input
                    aria-describedby={`${lengthField}-error`}
                    className="input"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="1.5 or 1:30"
                    value={state.durations[lengthField] ?? ''}
                    onChange={(e) =>
                      update({ durations: { ...state.durations, [lengthField]: e.target.value } })
                    }
                  />
                </label>
                <FieldError problems={shownProblems} field={lengthField} />
              </div>
            </div>
            {isSimulator && state.device.trim() && !evaluation.device ? (
              <>
                <p className="muted entry-hint">
                  {state.device.trim()} is new; it is added to your simulators when you save.
                </p>
                <div className="entry-grid">
                  <div className="entry-field">
                    <label className="field">
                      Level
                      <select
                        className="input"
                        value={state.deviceLevel}
                        onChange={(e) =>
                          update({ deviceLevel: e.target.value as DeviceLevel | '' })
                        }
                      >
                        <option value="">Choose…</option>
                        {DEVICE_LEVELS.map((l) => (
                          <option key={l.value} value={l.value}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="field">
                    Type it represents
                    <select
                      className="input"
                      value={state.deviceType}
                      onChange={(e) => update({ deviceType: e.target.value })}
                    >
                      <option value="">None or not known</option>
                      {typeIds.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            ) : null}
          </Section>
        )}

        {profile.kind !== 'ground' ? (
          <Section title={isFlight ? 'Approaches and go-arounds' : 'Approaches and holds'}>
            {state.approaches.map((a, i) => (
              <div key={i} className="entry-row">
                <select
                  className="input"
                  aria-label={`Approach ${i + 1} type`}
                  value={a.type}
                  onChange={(e) =>
                    update({
                      approaches: state.approaches.map((x, j) =>
                        j === i ? { ...x, type: e.target.value as ApproachType } : x,
                      ),
                    })
                  }
                >
                  {APPROACH_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {approachLabel(t)}
                    </option>
                  ))}
                </select>
                <input
                  className="input entry-short"
                  aria-label={`Approach ${i + 1} runway`}
                  placeholder="Rwy"
                  autoCapitalize="characters"
                  value={a.runway}
                  onChange={(e) =>
                    update({
                      approaches: state.approaches.map((x, j) =>
                        j === i ? { ...x, runway: e.target.value } : x,
                      ),
                    })
                  }
                />
                <input
                  className="input entry-short"
                  aria-label={`Approach ${i + 1} airport`}
                  placeholder={
                    isFlight ? (toAirport?.ident ?? state.to.toUpperCase()) || 'Airport' : 'Airport'
                  }
                  autoCapitalize="characters"
                  value={a.airport}
                  onChange={(e) =>
                    update({
                      approaches: state.approaches.map((x, j) =>
                        j === i ? { ...x, airport: e.target.value } : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="btn btn-link"
                  aria-label={`Remove approach ${i + 1}`}
                  onClick={() => update({ approaches: state.approaches.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
                <FieldError problems={shownProblems} field={`approach-${i}`} />
              </div>
            ))}
            <div className="actions">
              {QUICK_APPROACHES.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="btn"
                  onClick={() =>
                    update({
                      approaches: [...state.approaches, { type: t, runway: '', airport: '' }],
                    })
                  }
                >
                  + {approachLabel(t)}
                </button>
              ))}
            </div>
            {shows('goArounds') ? (
              <>
                {state.events.map((ev, i) => (
                  <div key={`ev-${i}`} className="entry-row">
                    <span className="entry-event">{EVENT_LABELS[ev.kind]}</span>
                    <input
                      className="input"
                      aria-label={`${EVENT_LABELS[ev.kind]} ${i + 1} reason`}
                      placeholder="Reason, e.g. unstable below 1000 ft"
                      value={ev.reason ?? ''}
                      onChange={(e) =>
                        update({
                          events: state.events.map((x, j) =>
                            j === i ? { ...x, reason: e.target.value } : x,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-link"
                      aria-label={`Remove ${EVENT_LABELS[ev.kind].toLowerCase()} ${i + 1}`}
                      onClick={() => update({ events: state.events.filter((_, j) => j !== i) })}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="actions">
                  {(['go-around', 'missed-approach'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className="btn"
                      onClick={() => update({ events: [...state.events, { kind }] })}
                    >
                      + {EVENT_LABELS[kind]}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            {shows('holds') ? (
              <div className="entry-field entry-short-field">
                <label className="field">
                  Holds
                  <input
                    className="input"
                    inputMode="numeric"
                    aria-describedby="holds-error"
                    value={state.holds}
                    onChange={(e) => update({ holds: e.target.value })}
                  />
                </label>
                <FieldError problems={shownProblems} field="holds" />
              </div>
            ) : null}
          </Section>
        ) : null}

        {isInstruction ? (
          <Section title="Instruction given">
            <div className="actions" role="group" aria-label="Towards">
              {INSTRUCTION_LEVELS.map((level) => (
                <label key={level} className="check">
                  <input
                    type="checkbox"
                    checked={state.levels.includes(level)}
                    onChange={(e) =>
                      update({
                        levels: e.target.checked
                          ? [...state.levels, level]
                          : state.levels.filter((l) => l !== level),
                      })
                    }
                  />
                  <span>{INSTRUCTION_LEVEL_NAMES[level]}</span>
                </label>
              ))}
            </div>
            <p className="muted entry-hint">
              What the dual given was towards. Single- or multi-engine, land or sea comes from the
              aircraft’s type.
            </p>
          </Section>
        ) : null}

        <Section title={isFlight ? 'Crew' : 'People'}>
          <datalist id="entry-people">
            {people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          {state.crew.map((c, i) => (
            <div key={i} className="entry-row">
              <input
                className="input"
                list="entry-people"
                aria-label={`Crew member ${i + 1} name`}
                placeholder="Name"
                value={c.name}
                onChange={(e) =>
                  update({
                    crew: state.crew.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                  })
                }
              />
              <select
                className="input"
                aria-label={`Crew member ${i + 1} role`}
                value={c.role}
                onChange={(e) =>
                  update({
                    crew: state.crew.map((x, j) =>
                      j === i ? { ...x, role: e.target.value as CrewRole } : x,
                    ),
                  })
                }
              >
                {[
                  ...CREW_ROLES,
                  ...(shows('crewCabin') || c.role === 'cabin'
                    ? [{ value: 'cabin' as CrewRole, label: 'Flight attendant' }]
                    : []),
                  ...(shows('passengers') || c.role === 'passenger'
                    ? [{ value: 'passenger' as CrewRole, label: 'Passenger' }]
                    : []),
                  ...(isInstruction || c.role === 'student'
                    ? [{ value: 'student' as CrewRole, label: 'Student' }]
                    : []),
                ].map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-link"
                aria-label={`Remove crew member ${i + 1}`}
                onClick={() => update({ crew: state.crew.filter((_, j) => j !== i) })}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="actions">
            {shows('crewPilots') ? (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  update({
                    crew: [
                      ...state.crew,
                      { name: '', role: state.seat === 'SIC' || !isFlight ? 'PIC' : 'SIC' },
                    ],
                  })
                }
              >
                + Pilot
              </button>
            ) : null}
            {isInstruction ? (
              <button
                type="button"
                className="btn"
                onClick={() => update({ crew: [...state.crew, { name: '', role: 'student' }] })}
              >
                + Student
              </button>
            ) : shows('crewInstruction') ? (
              <button
                type="button"
                className="btn"
                onClick={() => update({ crew: [...state.crew, { name: '', role: 'instructor' }] })}
              >
                + Instructor
              </button>
            ) : null}
            {shows('crewCabin') ? (
              <button
                type="button"
                className="btn"
                onClick={() => update({ crew: [...state.crew, { name: '', role: 'cabin' }] })}
              >
                + Flight attendant
              </button>
            ) : null}
            {shows('passengers') ? (
              <button
                type="button"
                className="btn"
                onClick={() => update({ crew: [...state.crew, { name: '', role: 'passenger' }] })}
              >
                + Passenger
              </button>
            ) : null}
          </div>
          {showsPassengerCount ? (
            <div className="entry-field entry-short-field">
              <label className="field">
                Passenger count
                <input
                  className="input"
                  inputMode="numeric"
                  autoComplete="off"
                  aria-describedby="passengerCount-error"
                  value={state.passengerCount}
                  onChange={(e) => update({ passengerCount: e.target.value })}
                />
              </label>
              <FieldError problems={shownProblems} field="passengerCount" />
            </div>
          ) : null}
        </Section>

        {isFlight || loggedFields.length > 0 ? (
          <Section title="Time logged">
            {isFlight ? (
              <p className="muted entry-hint">
                {typesTotal
                  ? `Type the total, or it comes from the hobbs or block times. ${isInstruction ? 'PIC and dual given follow it' : 'The rest follow from it'}; type over any of them to change it.`
                  : 'Worked out from the times, seat and airports. Type over any of them to change it.'}
              </p>
            ) : null}
            <div className="entry-counts">
              {isFlight && !typesTotal ? (
                <div className="field">
                  Total
                  <span className="entry-value">
                    {preview ? formatHM(preview.durations.total) : '–'}
                  </span>
                </div>
              ) : null}
              {loggedFields.map((field) => (
                <div key={field} className="entry-field">
                  <label className="field">
                    {DURATION_LABELS[field]}
                    <input
                      aria-describedby={`${field}-error`}
                      className="input"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={preview ? formatHM(preview.durations[field]) : ''}
                      value={state.durations[field] ?? ''}
                      onChange={(e) =>
                        update({ durations: { ...state.durations, [field]: e.target.value } })
                      }
                    />
                  </label>
                  <FieldError problems={shownProblems} field={field} />
                </div>
              ))}
            </div>
          </Section>
        ) : null}

        <Section title="Remarks">
          <textarea
            className="input textarea"
            aria-label="Remarks"
            value={state.remarks}
            onChange={(e) => update({ remarks: e.target.value })}
          />
        </Section>

        <Section title={showsMarks ? 'Flag and events' : 'Flag'}>
          <div className="actions" role="group" aria-label="Marks">
            <label className="check">
              <input
                type="checkbox"
                checked={state.flagged}
                onChange={(e) => update({ flagged: e.target.checked })}
              />
              <span>Flagged</span>
            </label>
            {showsMarks
              ? ENTRY_MARKS.map((mark) => (
                  <label key={mark} className="check">
                    <input
                      type="checkbox"
                      checked={state.marks.includes(mark)}
                      onChange={(e) =>
                        update({
                          marks: e.target.checked
                            ? [...state.marks, mark]
                            : state.marks.filter((m) => m !== mark),
                        })
                      }
                    />
                    <span>{ENTRY_MARK_NAMES[mark]}</span>
                  </label>
                ))
              : null}
          </div>
          <p className="muted entry-hint">
            {isFlight ? 'A flight' : 'An entry'} flagged or marked can be found again with the
            logbook’s Marks filter.
          </p>
        </Section>

        <div className="entry-save" aria-live="polite">
          {waitingForAirports ? (
            <p className="muted" role="status">
              Loading airport data…
            </p>
          ) : null}
          {isFlight && airportsState.status === 'failed' ? (
            <p className="typed-error">
              The airport data could not be loaded, so local times, night time and the PF landing
              cannot be worked out. Reload the app while online.
            </p>
          ) : null}
          {mistakes.length > 0 ? (
            <ul className="entry-problems" aria-label="Before saving">
              {mistakes.map((p, i) => (
                <li key={i}>{p.message}</li>
              ))}
            </ul>
          ) : null}
          {needsConfirm ? (
            <p className="entry-problems">
              Confirm the type change above, or choose the tail’s type.
            </p>
          ) : null}
          {typedTotal && preview ? (
            <p className="muted">
              The total, {formatHM(preview.durations.total)}, was typed and differs from the block
              time, {formatHM(block!)}.{' '}
              <button type="button" className="btn btn-link" onClick={() => setState(blockFix)}>
                Use the block time
              </button>
            </p>
          ) : null}
          {evaluation.notes.map((n, i) => (
            <p key={i} className="muted">
              {n.message}
            </p>
          ))}
          {topFinding ? (
            <button
              type="button"
              className={`entry-look finding--${topFinding.severity}`}
              aria-expanded={showFindings}
              aria-controls="entry-findings"
              onClick={() => setShowFindings((open) => !open)}
            >
              <span className="finding-sev">
                <span aria-hidden="true" className="finding-symbol">
                  {SEVERITY_SYMBOL[topFinding.severity]}
                </span>
                {showFindings
                  ? plural(findings.length, 'thing worth a look', 'things worth a look')
                  : SEVERITY_WORD[topFinding.severity]}
              </span>{' '}
              {showFindings ? null : <span className="entry-look-text">{topFinding.message}</span>}{' '}
              <span className="entry-look-more">
                {showFindings
                  ? 'Hide'
                  : findings.length > 1
                    ? `+${findings.length - 1} more`
                    : 'Show'}
              </span>
            </button>
          ) : null}
          {topFinding && showFindings ? (
            <ul
              id="entry-findings"
              className="finding-list entry-findings"
              aria-label="Worth a look"
            >
              {findings.map((f, i) => (
                <li key={`${f.ruleId}:${i}`} className={`finding finding--${f.severity}`}>
                  <p className="finding-message">
                    <span className="finding-sev">{SEVERITY_WORD[f.severity]}</span> {f.message}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
          {phase.name === 'failed' ? (
            <p role="alert" className="typed-error">
              Not saved: {phase.message}
            </p>
          ) : null}
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canSave}
              onClick={() => void save()}
            >
              {phase.name === 'saving'
                ? 'Saving…'
                : editing && evaluation.unchanged
                  ? 'No changes'
                  : 'Save'}
            </button>
            {editing ? (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void dropKeptEdit(editing.id).catch(() => undefined);
                  void navigate(`/entry/${encodeURIComponent(editing.id)}`);
                }}
              >
                Cancel
              </button>
            ) : null}
            <span className="muted">
              {needs.length > 0
                ? `Still needed: ${needs.join(', ')}`
                : preview && !timesWrong
                  ? isFlight
                    ? `${formatHM(preview.durations.total)} ${typesTotal ? 'total' : 'block'}`
                    : `${formatHM(preview.durations[lengthField])} session`
                  : ''}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

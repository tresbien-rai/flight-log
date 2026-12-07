/**
 * Glue between the stored files and decisions and the pure audit steps in core.
 * See docs/DESIGN.md §7.
 */
import {
  airlineDirectory,
  completeAirlines,
  completeEmployment,
  convertEntryFlightNumbers,
} from '@core/airlines';
import type { AirportLookup } from '@core/airports';
import { linkTypedToImported } from '@core/entries';
import {
  COLUMN_PRESETS,
  importForeFlight,
  importLogTen,
  type ImportResult,
  type SourceId,
} from '@core/importers';
import {
  matchRecords,
  resolve,
  toMergedLogbook,
  type Decision,
  type MatchResult,
  type Resolution,
  type ResolveOptions,
} from '@core/reconcile';
import type { BookInfo, LogbookStore } from './types';

/** Which app is side `a` and which is side `b` in stored decisions. Never swap these. */
export const AUDIT_SIDES = { a: 'logten', b: 'foreflight' } as const satisfies Record<
  'a' | 'b',
  SourceId
>;

export interface Audit {
  a: ImportResult;
  b: ImportResult;
  match: MatchResult;
  decisions: Decision[];
  resolution: Resolution;
  /** What the resolution was made with; kept so a re-resolve uses the same. */
  options: ResolveOptions;
}

export type AuditOutcome = { ok: true; audit: Audit } | { ok: false; missing: SourceId[] };

function parse(source: SourceId, text: string): ImportResult {
  const importer = source === 'logten' ? importLogTen : importForeFlight;
  return importer(text, { columns: COLUMN_PRESETS[source] });
}

/** Parses both stored files, pairs them and applies every stored decision. */
export async function loadAudit(
  store: LogbookStore,
  options: ResolveOptions = {},
): Promise<AuditOutcome> {
  const [fileA, fileB, decisions] = await Promise.all([
    store.loadSourceFile(AUDIT_SIDES.a),
    store.loadSourceFile(AUDIT_SIDES.b),
    store.listDecisions(),
  ]);
  if (!fileA || !fileB) {
    const missing: SourceId[] = [];
    if (!fileA) missing.push(AUDIT_SIDES.a);
    if (!fileB) missing.push(AUDIT_SIDES.b);
    return { ok: false, missing };
  }
  const a = parse(AUDIT_SIDES.a, fileA.text);
  const b = parse(AUDIT_SIDES.b, fileB.text);
  const match = matchRecords(a.records, b.records);
  return {
    ok: true,
    audit: { a, b, match, decisions, options, resolution: resolve(match, decisions, options) },
  };
}

/**
 * The same audit with a different set of decisions or options; nothing is parsed or matched
 * again.
 */
export function reresolve(
  audit: Audit,
  decisions: Decision[],
  options: ResolveOptions = audit.options,
): Audit {
  return { ...audit, decisions, options, resolution: resolve(audit.match, decisions, options) };
}

/**
 * Writes the merged logbook as the `main` book, replacing what came from the imports. An entry
 * that was already in `main` keeps its creation time and acknowledged findings. Entries typed
 * in this app are kept as they are, with the people and aircraft they name; corrections to
 * imported entries are kept apart and still apply (see `entries.ts`).
 *
 * Imported marketing flight numbers are converted by the pilot's employment, and an imported
 * entry for a flight also typed here is left out, the typed entry linked to it (step 9g).
 */
const hours = (minutes: number) => (minutes / 60).toFixed(1);

export async function writeMainBook(
  store: LogbookStore,
  audit: Audit,
  deps: { airports?: AirportLookup; now: () => string },
): Promise<BookInfo> {
  const { logbook, notes } = toMergedLogbook(audit.resolution, audit, { airports: deps.airports });
  const now = deps.now();
  const [old, employment, airlines] = await Promise.all([
    store.loadBook('main'),
    store.loadProfileDoc('employment').then(completeEmployment),
    store.loadProfileDoc('airlines').then(completeAirlines),
  ]);
  const previous = new Map(old?.entries.map((e) => [e.id, e]));

  const converted = convertEntryFlightNumbers(
    logbook.entries,
    employment,
    airlineDirectory(airlines),
  );
  if (converted.converted > 0) {
    notes.push({
      code: 'flight-numbers-converted',
      message:
        converted.converted === 1
          ? '1 marketing flight number was converted to an operating number by your employment.'
          : `${converted.converted} marketing flight numbers were converted to operating numbers by your employment.`,
    });
  }

  // A flight typed here that also came in an export counts once: as typed.
  const typed = (old?.entries ?? []).filter((e) => e.source.kind !== 'import');
  const links = linkTypedToImported(converted.entries, typed);
  const linkedImports = new Map([...links].map(([typedId, importedId]) => [importedId, typedId]));
  const typedById = new Map(typed.map((e) => [e.id, e]));
  for (const e of converted.entries) {
    const typedId = linkedImports.get(e.id);
    const mine = typedId === undefined ? undefined : typedById.get(typedId);
    if (!mine || mine.durations.total === e.durations.total) continue;
    notes.push({
      code: 'linked-differs',
      entryId: mine.id,
      message: `${mine.date} ${mine.from ?? ''}${mine.to ? `–${mine.to}` : ''}${mine.flightNumber ? ` (${mine.flightNumber})` : ''}: typed here as ${hours(mine.durations.total)} h, exported as ${hours(e.durations.total)} h. The typed entry is kept.`,
    });
  }
  if (links.size > 0) {
    notes.push({
      code: 'linked-typed',
      message:
        links.size === 1
          ? '1 entry typed here is also in the exports: it is kept, and the imported one left out.'
          : `${links.size} entries typed here are also in the exports: they are kept, and the imported ones left out.`,
    });
  }

  const merged = converted.entries
    .filter((e) => !linkedImports.has(e.id))
    .map((e) => {
      const before = previous.get(e.id);
      return {
        ...e,
        createdAt: before?.createdAt ?? now,
        updatedAt: now,
        acknowledged: before?.acknowledged ?? [],
      };
    });
  const mergedIds = new Set(merged.map((e) => e.id));
  const kept = typed
    .filter((e) => !mergedIds.has(e.id))
    .map((e) => {
      const link = links.get(e.id);
      if (link === e.linkedImportId) return e;
      const next = { ...e };
      if (link === undefined) delete next.linkedImportId;
      else next.linkedImportId = link;
      return next;
    });
  const missing = <T extends { id: string }>(
    have: readonly T[],
    from: readonly T[] | undefined,
    used: Set<string>,
  ) => {
    const ids = new Set(have.map((x) => x.id));
    return (from ?? []).filter((x) => used.has(x.id) && !ids.has(x.id));
  };
  const people = missing(
    logbook.people,
    old?.people,
    new Set(kept.flatMap((e) => e.crew.map((c) => c.personId))),
  );
  const airframes = missing(
    logbook.airframes,
    old?.airframes,
    new Set(kept.flatMap((e) => (e.airframeId ? [e.airframeId] : []))),
  );
  const entries = [...merged, ...kept];
  const info = { updatedAt: now, issues: [], notes };
  await store.replaceBook(
    'main',
    {
      ...logbook,
      entries,
      people: [...logbook.people, ...people],
      airframes: [...logbook.airframes, ...airframes],
    },
    info,
  );
  return {
    ...info,
    book: 'main',
    entryCount: entries.filter((e) => e.deletedAt === undefined).length,
  };
}

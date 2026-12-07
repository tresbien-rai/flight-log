/**
 * A flight typed in this app and the same flight arriving in a later export, while the pilot
 * logs in parallel (DESIGN §5, "Switching over"): recognised as one flight, so "Build my
 * logbook" keeps the typed entry and leaves the imported one out.
 *
 * Two entries are the same flight when they are of one kind on one date, in the same aircraft
 * (or device), between the same airports, and their out times are within a few minutes, or,
 * without out times on both, their lengths are. A link made once is kept on later builds as
 * long as the imported entry is still there, whatever has been changed since.
 */
import type { Entry } from '../model';
import { minutesBetween } from '../time';

/** Out times this close (minutes) are one departure, typed from the clock or from ACARS. */
const OUT_TOLERANCE = 5;
/** Lengths this close are one flight: a tenth of an hour either way, and rounding. */
const LENGTH_TOLERANCE = 6;

const length = (e: Entry) =>
  e.kind === 'simulator'
    ? e.durations.simulator
    : e.kind === 'ground'
      ? e.durations.groundTraining
      : e.durations.total;

const upper = (s: string | undefined) => (s ?? '').toUpperCase();

/** How far apart two entries are as one flight, or undefined when they cannot be one. */
function distance(typed: Entry, imported: Entry): number | undefined {
  if (typed.kind !== imported.kind || typed.date !== imported.date) return undefined;
  if (typed.kind === 'flight') {
    if (typed.airframeId && imported.airframeId && typed.airframeId !== imported.airframeId) {
      return undefined;
    }
    if (upper(typed.from) !== upper(imported.from)) return undefined;
    if (upper(typed.to ?? typed.from) !== upper(imported.to ?? imported.from)) return undefined;
    if (typed.out && imported.out) {
      const apart = Math.abs(minutesBetween(typed.out, imported.out));
      return apart <= OUT_TOLERANCE ? apart : undefined;
    }
  }
  if (typed.kind === 'simulator' && typed.deviceId !== imported.deviceId) return undefined;
  const apart = Math.abs(length(typed) - length(imported));
  return apart <= LENGTH_TOLERANCE ? apart : undefined;
}

/**
 * Which imported entry each typed entry stands for: typed id to imported id, one to one.
 * Deleted typed entries link to nothing, so a deleted duplicate lets the import back in.
 */
export function linkTypedToImported(
  imported: readonly Entry[],
  typed: readonly Entry[],
): Map<string, string> {
  const links = new Map<string, string>();
  const taken = new Set<string>();
  const live = typed.filter((e) => e.source.kind !== 'import' && e.deletedAt === undefined);
  const importedIds = new Set(imported.map((e) => e.id));
  // Links made before stand while their imported entry does.
  for (const e of live) {
    const id = e.linkedImportId;
    if (id === undefined || !importedIds.has(id) || taken.has(id)) continue;
    links.set(e.id, id);
    taken.add(id);
  }
  // The rest: the closest pairs first.
  const byDate = new Map<string, Entry[]>();
  for (const e of imported) {
    if (e.deletedAt !== undefined) continue;
    const list = byDate.get(e.date);
    if (list) list.push(e);
    else byDate.set(e.date, [e]);
  }
  const pairs: { typed: string; imported: string; distance: number }[] = [];
  for (const e of live) {
    if (links.has(e.id)) continue;
    for (const other of byDate.get(e.date) ?? []) {
      if (taken.has(other.id)) continue;
      const d = distance(e, other);
      if (d !== undefined) pairs.push({ typed: e.id, imported: other.id, distance: d });
    }
  }
  pairs.sort(
    (a, b) =>
      a.distance - b.distance ||
      a.typed.localeCompare(b.typed) ||
      a.imported.localeCompare(b.imported),
  );
  for (const p of pairs) {
    if (links.has(p.typed) || taken.has(p.imported)) continue;
    links.set(p.typed, p.imported);
    taken.add(p.imported);
  }
  return links;
}

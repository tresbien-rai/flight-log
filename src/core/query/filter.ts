import { flightNumberSearchForms } from '../airlines/flightNumbers';
import { formatFlightNumber } from '../importers/normalize/flightNumber';
import type { Entry } from '../model';
import { ENTRY_MARK_NAMES } from '../model';
import type { EntryFilter, LogbookIndex, MarkFilter } from './types';

const hasAny = <T>(list: readonly T[] | undefined): list is readonly T[] =>
  list !== undefined && list.length > 0;

const words = (text: string | undefined): string[] =>
  (text ?? '').toLowerCase().split(/\s+/).filter(Boolean);

/** True when the filter would keep every non-deleted entry. */
export function isEmptyFilter(filter: EntryFilter): boolean {
  return (
    words(filter.text).length === 0 &&
    !filter.dateFrom &&
    !filter.dateTo &&
    !hasAny(filter.rules) &&
    !hasAny(filter.kinds) &&
    !hasAny(filter.typeIds) &&
    !hasAny(filter.seats) &&
    filter.entryIds === undefined &&
    !filter.onlyFlagged &&
    !hasAny(filter.marks)
  );
}

/** Whether an entry is flagged by the pilot or carries the mark. */
export function hasMark(entry: Entry, mark: MarkFilter): boolean {
  return mark === 'flagged' ? entry.flagged === true : (entry.marks?.includes(mark) ?? false);
}

function searchText(entry: Entry, index: LogbookIndex): string {
  const type = index.typeOf(entry);
  return [
    index.tailOf(entry),
    entry.from,
    entry.to,
    entry.route,
    entry.flightNumber,
    // Found whether the query is typed `DL3939` or `DL 3939`, and, for a regional flight,
    // by the partner's number (`DL5123` for `SKW5123` marketed by DL) or the digits alone.
    entry.flightNumber && formatFlightNumber(entry.flightNumber, 'spaced'),
    ...(entry.flightNumber
      ? flightNumberSearchForms({
          flightNumber: entry.flightNumber,
          marketingCarrier: entry.marketingCarrier,
        })
      : []),
    entry.flightNumber && entry.marketingCarrier
      ? `${entry.marketingCarrier} ${entry.flightNumber.replace(/^[A-Z]{3}(?=\d)/, '')}`
      : undefined,
    type?.id,
    type?.model,
    ...entry.crew.map((c) => index.person(c.personId)?.name),
    ...(entry.marks ?? []).map((m) => ENTRY_MARK_NAMES[m]),
    entry.remarks,
  ]
    .filter((s): s is string => !!s)
    .join(' ')
    .toLowerCase();
}

/** Entries matching every part of `filter`, in input order. Deleted entries never match. */
export function filterEntries(
  entries: readonly Entry[],
  filter: EntryFilter,
  index: LogbookIndex,
  flagged?: ReadonlySet<string>,
): Entry[] {
  const needles = words(filter.text);
  const { dateFrom, dateTo, rules, kinds, typeIds, aircraftIds, seats, onlyFlagged, marks } =
    filter;
  const only = filter.entryIds === undefined ? undefined : new Set(filter.entryIds);

  return entries.filter((entry) => {
    if (entry.deletedAt !== undefined) return false;
    if (only && !only.has(entry.id)) return false;
    if (hasAny(kinds) && !kinds.includes(entry.kind)) return false;
    if (hasAny(rules) && !rules.includes(entry.rule)) return false;
    if (hasAny(seats) && (entry.seat === undefined || !seats.includes(entry.seat))) return false;
    if (dateFrom || dateTo) {
      if (entry.date === '') return false;
      if (dateFrom && entry.date < dateFrom) return false;
      if (dateTo && entry.date > dateTo) return false;
    }
    if (onlyFlagged && !(flagged?.has(entry.id) ?? false)) return false;
    if (hasAny(marks) && !marks.some((m) => hasMark(entry, m))) return false;
    if (hasAny(aircraftIds)) {
      const id = entry.airframeId ?? entry.deviceId;
      if (id === undefined || !aircraftIds.includes(id)) return false;
    }
    if (hasAny(typeIds)) {
      const id = index.typeOf(entry)?.id;
      if (id === undefined || !typeIds.includes(id)) return false;
    }
    if (needles.length > 0) {
      const haystack = searchText(entry, index);
      if (!needles.every((w) => haystack.includes(w))) return false;
    }
    return true;
  });
}

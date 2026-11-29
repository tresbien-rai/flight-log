import type { SourceId } from '@core/importers';
import type { Logbook } from '@core/model';
import { NO_EDITS, type AircraftEdits } from '@core/aircraft';
import { decisionKey, type Decision } from '@core/reconcile';
import type { EntryEdits } from '@core/entries';
import {
  BOOK_IDS,
  type BookId,
  type BookInfo,
  type LogbookStore,
  type SourceFile,
} from '@storage/index';

/** A `LogbookStore` held in memory, for component tests. */
export function createMemoryStore(): LogbookStore & { settings: Map<string, unknown> } {
  const books = new Map<BookId, { logbook: Logbook; info: BookInfo }>();
  const settings = new Map<string, unknown>();
  const profileDocs = new Map<string, unknown>();
  const sources = new Map<SourceId, SourceFile>();
  const decisions = new Map<string, Decision>();
  let aircraftEdits: AircraftEdits = NO_EDITS;
  let entryEdits: EntryEdits = {};
  const listeners = new Set<() => void>();
  const notify = () => queueMicrotask(() => [...listeners].forEach((l) => l()));

  return {
    settings,
    listBooks: async () =>
      BOOK_IDS.flatMap((id) => {
        const held = books.get(id);
        return held ? [held.info] : [];
      }),
    loadBook: async (book) => books.get(book)?.logbook,
    replaceBook: async (book, logbook, info) => {
      books.set(book, { logbook, info: { ...info, book, entryCount: logbook.entries.length } });
      notify();
    },
    deleteBook: async (book) => {
      books.delete(book);
      if (book !== 'main') sources.delete(book);
      notify();
    },
    saveSourceFile: async (file) => {
      sources.set(file.source, file);
      notify();
    },
    loadSourceFile: async (source) => sources.get(source),
    listDecisions: async () => [...decisions.values()],
    loadAircraftEdits: async () => aircraftEdits,
    saveAircraftEdits: async (edits) => {
      aircraftEdits = edits;
      notify();
    },
    putInBook: async (book, parts, at) => {
      const held = books.get(book) ?? {
        logbook: { entries: [], airframes: [], aircraftTypes: [], devices: [], people: [] },
        info: { book, updatedAt: at, issues: [], notes: [], entryCount: 0 },
      };
      const upsert = <T extends { id: string }>(list: T[], more: T[] | undefined) => {
        const byId = new Map(list.map((x) => [x.id, x]));
        for (const x of more ?? []) byId.set(x.id, x);
        return [...byId.values()];
      };
      const logbook = {
        ...held.logbook,
        entries: upsert(held.logbook.entries, parts.entries),
        people: upsert(held.logbook.people, parts.people),
        airframes: upsert(held.logbook.airframes, parts.airframes),
      };
      const entryCount = logbook.entries.filter((e) => e.deletedAt === undefined).length;
      books.set(book, { logbook, info: { ...held.info, updatedAt: at, entryCount } });
      notify();
    },
    loadEntryEdits: async () => entryEdits,
    saveEntryEdits: async (edits) => {
      entryEdits = edits;
      notify();
    },
    loadProfileDoc: async (doc) => profileDocs.get(doc),
    saveProfileDoc: async (doc, value) => {
      profileDocs.set(doc, value);
    },
    putDecisions: async (list) => {
      for (const d of list) decisions.set(decisionKey(d), d);
      notify();
    },
    removeDecisions: async (keys) => {
      for (const key of keys) decisions.delete(key);
      notify();
    },
    replaceAll: async (snapshot) => {
      books.clear();
      for (const { book, logbook, info } of snapshot.books) {
        books.set(book, { logbook, info: { ...info, book, entryCount: logbook.entries.length } });
      }
      sources.clear();
      for (const file of snapshot.sources) sources.set(file.source, file);
      decisions.clear();
      for (const d of snapshot.decisions) decisions.set(decisionKey(d), d);
      aircraftEdits = snapshot.aircraftEdits;
      entryEdits = snapshot.entryEdits;
      profileDocs.clear();
      for (const [doc, value] of Object.entries(snapshot.documents)) profileDocs.set(doc, value);
      for (const [key, value] of Object.entries(snapshot.settings)) settings.set(key, value);
      notify();
    },
    getSetting: async <T>(key: string) => settings.get(key) as T | undefined,
    setSetting: async (key, value) => {
      settings.set(key, value);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

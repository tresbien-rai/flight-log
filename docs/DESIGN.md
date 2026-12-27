# Flight Log — Design Document

Status: **draft 2**, incorporating the pilot’s answers to the first round of open questions. Milestones 0–8 are built and milestone 9 (manual entry) is under way: steps 9a–9e, 9f (the simulator, ground, GA and instruction forms) and 9g (flight numbers and parallel logging on import) are built (§5). Sections marked "as built" describe what exists, the rest is the plan.

## 1. What this is

A personal pilot logbook that runs as an installable web app on an iPad. It is a logbook only: no charts, no flight planning, no EFB functions.

It exists because the two apps in use today (LogTen Pro and ForeFlight) are both "spreadsheets with a nice entry form". They accept anything, they model airline and GA flying the same way, and logging in both means auditing them against each other by hand.

### Goals

1. **Part 91 and Part 121 flying are different things in the data model.** Every entry carries its operating rule, and every list, filter, total and report can be split by it.
2. **The logbook checks what you type.** A rule engine flags entries that are impossible, unlikely, or incomplete.
3. **Aircraft change over time.** A tail can be re-registered, and an airframe can be converted (CRJ-700 → CRJ-550). The logbook records when, and counts each flight under what the aircraft was on that day.
4. **An experience report worth using for applications**, starting from ForeFlight's layout and improving it.
5. **Import, audit and merge the existing LogTen and ForeFlight logbooks** into one clean record, with every disagreement resolved by the pilot.
6. **Leave room for crew-schedule import and voice entry** without building them yet.

### Not goals (for now)

- Anything other than logging: no weather, charts, W&B, duty/rest legality calculation.
- Multi-user accounts or a hosted service. The design should not prevent sharing later, but nothing is built for it. The pilot now intends to let other pilots use the app one day (2026-12-06), so features they would need are recorded as later work (§5, "Later"), not built now.
- Non-FAA regulatory regimes.
- Endorsements, certificates and medical tracking, and currency tracking (possible later; cheap to add once the core exists; see §5, "Later").

### Decisions already made

| Question                              | Answer                                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Front end                             | React + TypeScript + Vite, installable PWA                                                             |
| Architecture                          | Architect's choice (see §3)                                                                            |
| Role next to LogTen / ForeFlight      | Runs alongside them at first, as an audit tool and report generator. Becomes the master logbook later. |
| When the two apps disagree            | No default winner. The pilot decides, with bulk actions for systematic patterns.                       |
| Logbook date                          | Local date at the departure airport                                                                    |
| Clock-time entry                      | UTC or local, both always shown; UTC is the default                                                    |
| Converted aircraft (CRJ-550, CRJ-450) | Their own lines on reports, shown as sub-lines beside the type they were converted from                |
| Hobbs / tach                          | Optional per profile; total time calculated from them when used                                        |
| Experience report                     | Start by matching ForeFlight's content, with every section, row and column switchable                  |
| Hosting                               | Railway (static site)                                                                                  |
| Drive layout                          | A visible "Flight Log" folder                                                                          |

---

## 2. What the real data says

Both exports (taken 2026-03-06) were profiled before designing anything. The findings below drive several decisions.

The exports are old and the pilot has since cleared the discrepancies listed here. The numbers stay in this document as evidence of what kinds of error occur, not as a to-do list.

|                       | LogTen Pro                                                                                                                                               | ForeFlight                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Format                | Tab-delimited, 280 columns, one row per leg, aircraft and type repeated on every row                                                                     | CSV with two stacked tables (aircraft, then flights), 68 columns |
| Rows                  | 1,652                                                                                                                                                    | 1,696 flights, 160 aircraft                                      |
| Date range            | 2014-02-25 → 2026-03-02                                                                                                                                  | same                                                             |
| Total time            | 2,637.3 h                                                                                                                                                | 2,662.2 h                                                        |
| Columns actually used | 124 of 280                                                                                                                                               | 58 of 68                                                         |
| Durations             | Decimal hours, 2 places                                                                                                                                  | Decimal hours, 1 place                                           |
| Clock times           | `HH:MM` UTC, airline legs only (since 2022-12)                                                                                                           | same                                                             |
| Date means            | same convention as each other (1,646 of 1,651 matched flights carry the same date); whether that is the UTC or the local date is not settled by the data |                                                                  |
| Simulator sessions    | 9 rows, one pseudo-tail                                                                                                                                  | 52 rows, five device IDs                                         |
| Part 121 marker       | `flight_faaPart121` on 498 of 616 airline legs                                                                                                           | custom `[Toggle]Part 121` on 482                                 |
| Part 91 marker        | never set                                                                                                                                                | none                                                             |

What follows from this:

- **A date is ambiguous without a stated convention.** A leg leaving LAX at 17:30 local is "today" locally and "tomorrow" in UTC. The two exports use the same convention as each other, but the files do not say which, so the new logbook stores exact UTC times and states what its date means (§4.2).
- **Neither logbook has the operating rule fully recorded.** About 120 airline legs have no Part 121 mark in either app, and no GA flight is marked Part 91 anywhere. This confirms goal 1 and means the import must infer a rule and ask for confirmation (§7.4).
- **"PIC + SIC + dual ≤ total" is not a valid check.** 160 dual-received flights also log PIC (legitimately, as a rated pilot under instruction), and every dual-given flight logs PIC. Validation rules have to know about roles (§6).
- **Zero landings is normal on an airline leg** (282 pilot-monitoring legs). The "takeoffs vs landings" check must depend on who was flying.
- **Aircraft records are messy in ways software should prevent:** `N738SK` and `N738SK␠` are two aircraft in ForeFlight; the CRJ-700 is spelled four ways; one CRJ is a "turbojet" and two have fixed gear.
- **Simulator time is modelled completely differently** in the two apps (a category in one, an equipment type in the other; session length in a different column from flight time in both). The new model treats a simulator session as its own kind of entry.
- **Both apps carry user-invented columns** that must survive: dual given split by student level (PPL / IRA / CPL), cross-country over 50 NM, passenger count, a "flag" toggle.
- **Approach strings are free text** ("ILS" and "ILS OR LOC RWY 24R" are the same thing; runway "6" vs "06").
- **`LOCAL` is used as a destination** on about 650 flights. It is not an airport.

### 2.1 First cross-match of the two exports

A throwaway script matched the two files flight by flight. This is a first pass, not the audit itself, but it sizes the job.

**Matching**

|                                                           | Count                                                |
| --------------------------------------------------------- | ---------------------------------------------------- |
| Matched one-to-one                                        | 1,651                                                |
| …on exact date, tail and airports                         | 1,634                                                |
| …date differs (by a day: 3; by weeks: 2), times identical | 5                                                    |
| …**tail differs**, same date, route and out time          | 8                                                    |
| …airport blank, `LOCAL` or different on one side          | 4                                                    |
| LogTen only                                               | 1 (a ground-training entry)                          |
| ForeFlight only                                           | 45 (43 simulator sessions, 2 zero-time airline rows) |

There is no real flight that exists in only one app. The 45 ForeFlight-only rows are simulator sessions never entered in LogTen (115.8 h of simulator time).

**Differences on matched flights**

| Field                                | Pairs differing                 | Nature                                                                                                    |
| ------------------------------------ | ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Total time                           | 506 by rounding only; 3 real    | ForeFlight keeps 0.1 h, LogTen 0.01 h. Real ones: **21.8 vs 2.3**, 1.2 vs 1.28, 1.3 vs 1.35               |
| PIC, dual received, dual given, solo | 0                               | identical                                                                                                 |
| Night                                | 44                              | ForeFlight always lower. LogTen often has night = full block time; ForeFlight looks auto-calculated       |
| Actual instrument                    | 30                              | both directions; individual entry differences                                                             |
| Simulated instrument                 | 26                              | 9 systematic (Redbird sessions), 17 individual                                                            |
| Landings                             | 34–56 depending on how compared | The apps count differently: LogTen's day landings include touch-and-goes, ForeFlight's are full-stop only |
| Takeoffs                             | 25 day, 11 night                | individual                                                                                                |
| Approaches                           | 18 count, 25 detail             | 16 approaches missing in ForeFlight; naming differs                                                       |
| Clock times                          | under 1%                        | 3 takeoff times differ by exactly 60 min, one is 00:00, one out time differs by 8 min                     |
| Tail number                          | 8                               | e.g. N706SK vs N768SK, N708SK vs N718SK — one app has the wrong aircraft                                  |
| Flight number                        | —                               | ForeFlight has no such field                                                                              |

**Grand totals (hours)**

|                   | LogTen  | ForeFlight | Why                                                          |
| ----------------- | ------- | ---------- | ------------------------------------------------------------ |
| Total             | 2,637.3 | 2,662.2    | +19.5 from one mistyped entry, +5.4 from per-flight rounding |
| Night             | 379.5   | 362.7      | 44 flights                                                   |
| Actual instrument | 128.7   | 125.5      | 30 flights                                                   |
| Simulator         | 9.5     | 125.3      | sessions logged only in ForeFlight                           |
| Landings          | 1,464   | 1,472      |                                                              |

What this adds to the design:

- **The audit is tractable.** Roughly 500 differences are rounding and can be resolved in one bulk decision. About 200 need a human look, and they cluster in night time, instrument time, landings and approaches.
- **Per-flight rounding costs real hours.** Rounding each flight to 0.1 h has inflated ForeFlight's total by 5.4 h over 1,650 flights. This is the case for storing minutes and rounding once.
- **One typo was worth 19.5 hours** and neither app noticed. A plausibility rule and a total derived from clock times each catch it.
- **Night time needs a stated policy** (computed from times and position, with override), because the two apps evidently used different ones.
- **Landing counts need exact definitions** (full-stop vs touch-and-go, day vs night) so that import maps each source correctly instead of comparing unlike numbers.
- **Wrong-tail entries are a real error class.** Schedule import would remove most of them; meanwhile the matcher must pair flights whose tails disagree and ask which is right.

---

## 3. Architecture

```
┌────────────────────────── iPad / browser ──────────────────────────┐
│                                                                    │
│   React UI  (src/app)                                              │
│      │                                                             │
│      ▼                                                             │
│   Core  (src/core)  — pure TypeScript, no browser APIs             │
│      model · validation · importers · reconcile · reports · time   │
│      │                                                             │
│      ▼                                                             │
│   Storage  (src/storage)                                           │
│      local database (IndexedDB)  ◄──── the app always reads/writes │
│      sync engine  ─────────────────┐   here first                  │
│                                    │                               │
└────────────────────────────────────┼───────────────────────────────┘
                                     ▼
                     Google Drive (the pilot's own account)
                     one app folder: logbook file + dated backups
```

### 3.1 No server

The app is static files plus the browser. Data lives in the browser's database and is synced to a folder in the pilot's own Google Drive.

Why:

- **Works with no signal.** Logging a flight on the ramp or in a hotel with bad Wi-Fi must never wait on a network. The local database is the working copy; Drive is the durable copy.
- **Nothing to run, pay for, or secure.** A logbook is a 20-year record. A server is one more thing that can lapse.
- **The data stays the pilot's.** It sits as a readable file in their Drive, not in someone's database.
- **Sharing later is free.** Another pilot opens the same URL, signs in with their own Google account, and gets their own logbook. No tenancy to design.

What it costs:

- **Google sign-in in the browser gives one-hour access with no silent renewal guarantee.** On an iPad home-screen app this can mean a sign-in prompt more often than is pleasant. Because the app is local-first, an expired sign-in only delays sync; it never blocks logging. If it proves annoying, a very small token-exchange service fixes it without touching anything else.
- **Voice entry and schedule import will probably need a small server-side piece** (to hold an API key for transcription, or to fetch a schedule from a site that blocks browsers). That is a separate, optional add-on behind the intake interface (§10), not a reason to put the logbook itself on a server.

### 3.2 The core is separate from the UI

Everything that decides what a logbook _means_ lives in `src/core` and may not touch React, the DOM, or storage: the data model, validation rules, importers, the matching and diffing logic, totals and reports. A lint rule enforces this.

This matters for three reasons. The logic is the valuable part and must be exhaustively unit-tested. The same code runs from the command line (`scripts/`) so audits can be run against the real exports before any UI exists. And it keeps a future backend, CLI or native wrapper possible without a rewrite.

### 3.3 Storage and sync

- **Local:** IndexedDB via Dexie. Tables: entries, airframes, aircraft types, people, airports (user-added only), custom field definitions, import batches, reconciliation decisions, settings. As built, the tables are those listed in `docs/HANDOFF.md` ("What is on the device"); user-added airports, custom field definitions (still hard-coded in `src/core/importers/presets.ts`) and import batches are not built yet.
- **Remote:** a visible "Flight Log" folder the app creates in Drive, using the narrow `drive.file` permission (the app can see only files it created). The folder is visible to the pilot, so the logbook file and backups can be copied or downloaded without the app.
- **File shape:** one `logbook.json` containing every record (about 2 MB for the current logbook), plus `backups/logbook-YYYY-MM-DD.json` written at most once a day and before every import or bulk change.
- **Merging two devices:** a three-way merge of backup files, record by record, against the last copy both sides agreed on. A record changed on one side only takes that side's version, so additions, edits and deletions come through; a record both sides changed differently takes the newer by its own timestamp. Before uploading, the app checks Drive's copy again and starts over if another device wrote meanwhile. For one pilot on one or two devices this is enough; it is deliberately not a general collaborative-editing system. As built, see "Merging with another device" below.
- **Schema version** is stored in the file. Migrations are pure functions in core, tested against saved samples of every earlier version.
- **Export is always available** without sign-in: full JSON, plus CSV in ForeFlight's import format (§9).

**As built (milestone 8, first part): the backup file.** Decided with the pilot:

- **The backup is the small one.** It holds what cannot be rebuilt: the two export files as imported, every audit decision, the aircraft edits, the profile documents (report layouts, pilot details), the merged logbook (`main`), and the two settings that are not one device's display choices (name order, flight-number style). The two imported books are left out and rebuilt on restore by importing the stored files again, the same code path as the Import screen. On exports the size of the real ones that rebuild takes well under a second, and the audit after a restore is identical because decisions are keyed by fingerprints of the raw rows, which are in the backup. This also keeps the file at about half the size of a full copy.
- **File shape** (`src/core/backup/types.ts`): one JSON document, `format: "flight-log-backup"`, a `version` (now 1) and `createdAt`. Sources and decisions are written in a fixed order so the same data gives the same file. `parseBackup` refuses, with a reason, anything that is not JSON, not one of ours, from a newer version, or missing a part; it never half-reads. Migrations are pure steps in `src/core/backup/migrate.ts`, and `fixtures/backup/` keeps a synthetic sample of every version, read by the tests.
- **Restore replaces, it does not merge.** Everything is prepared first and written in one transaction (`LogbookStore.replaceAll`), so a failure leaves the device as it was. The confirmation lists what the backup holds and what on the device is deleted, and offers to download the device's present contents first. An export file that can no longer be read into a book is still restored and reported. Display settings of the device (selected book, working report layout) are left alone. Merging is left to the two-device step.
- **On screen:** Settings → Backup: download, share (where the device's share sheet takes files, as on an iPad), restore from a file, when the last backup was made on this device, and whether the browser has promised to keep the data (`navigator.storage.persist`).
- **Order of the rest:** record-by-record merge of two devices waits until after manual entry (milestone 9), since nothing before then is typed on two devices.

**As built (milestone 8, second part): Drive sync.**

- **Sign-in.** Tried on the pilot's iPad on 2026-11-29: sign-in by Google's window (Google Identity Services' token client), from a browser tab, and a test write to Drive worked. That is "Sign in with Google". "Sign in by leaving this page instead" is a plain OAuth redirect (`src/app/lib/googleRedirect.ts`) kept as a fallback for browsers that block the window; it works only once the app's root is an authorised redirect URI, which it is not yet. The token lasts about an hour, is kept in `sessionStorage` so a reload within the hour stays signed in, and is never written to the database or the backup. An expired or refused sign-in only pauses syncing.
- **What is on Drive.** A visible "Flight Log" folder holding `logbook.json` (the backup file, §3.3 above) and a `backups` folder, pruned as §5 "step 9b" describes. Before `logbook.json` is replaced, Drive's present copy is copied (on Drive's side) to `backups/logbook-YYYY-MM-DD.json`, at most once per day, named by the day it was written, and always before an import, a rebuilt logbook, a restore or removed decisions, as `backups/logbook-YYYY-MM-DD-HHMM.json` (UTC).
- **When.** While signed in: a few seconds after any change, every ten minutes, when the app comes back to the front, and on "Sync now". A sync uploads only when the data changed (`backupFingerprint`, which ignores the backup's own date).
- **Never overwriting unseen work.** Each device remembers the Drive timestamp of the `logbook.json` it last wrote or read (`drive.sync` setting) and that file itself, as text (`drive.base`). If Drive's has changed since, an empty device is offered Drive's logbook; a device with data merges with it (next point) and uploads the merge, copying Drive's to `backups` first. The plan is a pure function, `planSync` in `src/core/backup/sync.ts`; the glue is `src/storage/driveSync.ts`; the engine is `src/app/sync/DriveSyncProvider.tsx`, mounted in the app shell so it runs on every screen.
- **Merging with another device (as built).** `mergeBackups(base, thisDevice, drive)` in `src/core/backup/merge.ts`, a pure function. Records are matched by key: entries, airframes, types, devices and people by id; decisions by their key; export files by source; corrections by entry; aircraft edits per record; profile documents and settings by name. For each record: the same on both sides, or changed on one side only, takes that version (an addition, an edit or a deletion). Changed differently on both sides is a conflict: the newer wins by the record's own timestamp (entries `updatedAt`, or `deletedAt` if later; corrections `editedAt`; decisions `decidedAt`; export files `importedAt`; the logbook's build `updatedAt`); a deletion on one side against an edit on the other keeps the edit; a record with no timestamp (profile documents, settings, aircraft edits) keeps this device's. Every conflict is reported, and Settings → Google Drive says what the merge brought in and which conflicts it settled. `mergeWithDrive` writes the merge to the device (books for unchanged export files are reused, not converted again), re-reads the device first and starts over if it changed while merging, checks Drive's timestamp again before uploading and starts over if another device wrote (three tries), then uploads and remembers the merge as the new base. Limits: a device with no base (the first merge after this was built) keeps everything from both sides, so a deletion made on one device comes back; a typed entry that duplicates an import made on the other device is linked only when the logbook is next rebuilt.
- **A record** of sign-ins and syncs (`drive.record` setting) is shown in Settings with the browser's identity, for diagnosing sign-in on a device.

### 3.4 Hosting

The built app is static files, served from Railway alongside the pilot's assistant app. Deployment is a build on push to the main branch. Nothing on Railway holds logbook data.

---

## 4. Data model

Sketches only; field lists are not final.

### 4.1 Entry

One entry is one leg, one simulator session, or one ground-training session.

```ts
type EntryKind = 'flight' | 'simulator' | 'ground';
type OperatingRule = '91' | '121' | '135' | 'other';

interface Entry {
  id: string;
  kind: EntryKind;

  // When
  date: string; // logbook date, YYYY-MM-DD (see 4.2)
  out?: string;
  off?: string;
  on?: string;
  in?: string; // UTC instants
  hobbsOut?: number; // tenths of an hour, as shown on the meter
  hobbsIn?: number;
  tachOut?: number;
  tachIn?: number;
  totalSource: 'block' | 'hobbs' | 'typed';
  scheduledOut?: string;
  scheduledIn?: string;

  // What kind of flying
  rule: OperatingRule; // required on every flight
  operatorId?: string; // airline / flight school / none
  flightNumber?: string;

  // Where
  from?: string;
  to?: string; // airport idents; `to` omitted = local flight
  route?: string;

  // In what
  airframeId: string; // or a training-device id for simulators
  typeOverride?: string; // rare: overrides what the airframe was on this date

  // Role
  seat?: 'PIC' | 'SIC';
  pilotFlying?: boolean;

  // Durations, integer minutes
  total: number;
  pic: number;
  sic: number;
  solo: number;
  night: number;
  crossCountry: number;
  actualInstrument: number;
  simulatedInstrument: number;
  dualReceived: number;
  dualGiven: number;
  simulator: number;
  groundTraining: number;

  // Counts
  dayTakeoffs: number;
  nightTakeoffs: number;
  dayLandings: number;
  nightLandings: number; // each split full-stop / touch-and-go
  approaches: Approach[];
  holds: number;
  goArounds: number;

  crew: CrewMember[]; // personId + role
  custom: Record<string, number | boolean | string>; // user-defined fields
  remarks?: string;

  // Bookkeeping
  source: { kind: 'manual' | 'import' | 'schedule' | 'voice'; batchId?: string };
  acknowledged: string[]; // ids of validation findings the pilot has accepted
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}
```

Points worth calling out:

- **`rule` is a required field, not a tag.** It is chosen by the entry profile (§5), so in practice it is never typed.
- **Durations are whole minutes.** Airline block times come in minutes; decimal hours are a display format. Storing minutes removes the rounding disagreements seen between the two apps (ForeFlight rounds to 0.1 h per flight, LogTen keeps 0.01 h), and lets a report choose its own rounding. Totals are summed in minutes and rounded once.
- **Where clock times exist, `total` is derived from them** (in − out) and cannot silently disagree. This would have caught the one 21.8 h entry for a 2.3 h leg in ForeFlight.
- **A simulator session is `kind: 'simulator'`**, with its length in `simulator`, `total` zero, no airports required, and a training device instead of an airframe. Simulated-instrument time and approaches are allowed on it.
- **Approaches are structured:** type from a fixed list (ILS, LOC, RNAV (GPS), RNAV (RNP), VOR, NDB, visual, …), runway normalised to two digits + L/C/R, airport, and flags (circle-to-land, missed). The chart title can be kept as a note.
- **Custom fields.** The pilot's own columns in the two exports turn out to be things a logbook should know about, so they become built-in fields rather than custom ones (decided 2026-12-06, §5 "Fields"): passenger count and the flag are native fields in both apps; `DG-PPL` / `DG-IRA` / `DG-CPL` (dual given split by the level taught) become ticks for the level of instruction on an instruction flight; cross-country over 50 NM is already a built-in, because it can be checked against the distance between the airports. The importers read them into `custom` (`src/core/importers/presets.ts`); as the logbook is built, the dual-given values become level ticks (`levelsFromCustom`, step 9f4) and passenger count, the flag and the event marks become the entry's own fields (`builtInsFromCustom`, step 9h). The matching LogTen columns arrive unlabelled (`customTime1/2/3` and `customTime10`); the pilot has confirmed they are the same four fields, and matching column totals identifies fields 1, 2 and 3 as CPL, IRA and PPL. Fully custom fields (a name, a type of duration, count, toggle or text, and which profiles show it) remain for the pilot's own use, later.

### 4.2 Dates and times

- Clock times are stored as UTC instants (`2025-06-22T17:31Z`), never as bare `HH:MM`.
- `date` is the **local date at the departure airport**, which is what a paper logbook and an airline schedule use. When out-time and departure airport are known it is derived; for older entries with no clock times it is stored as given.
- The UTC date is always available as a derived value.
- **Imports are UTC-dated.** Both the LogTen and the ForeFlight export date an airline leg by the UTC date of departure (a leg leaving Los Angeles at 18:38 local on the 30th is dated the 31st). The converter takes the source date as UTC, resolves the clock times against it, and derives the local date from the departure airport's time zone. Reports that help the pilot find an entry in the old app show the source's date.

**Entering clock times.** ACARS reports give UTC, and typing UTC avoids conversion mistakes, so UTC is the default. Like LogTen, and unlike ForeFlight:

- Each time field accepts either UTC or local, with a switch on the form (remembered per profile).
- Whichever is typed, the other is shown beside it at once, using the time zone of the relevant airport (departure for out/off, arrival for on/in).
- The local date, and a "+1" marker when a leg crosses midnight in either zone, are shown as soon as the out time is entered, so a wrong date is visible before saving.
- Only the UTC instant is stored. Local is always computed, so a time-zone database update can never change what was logged.

This needs a time zone for every airport, which the bundled airport table carries (§4.4).

**Hobbs and tach.** Optional, switched on per profile (off by default, intended for GA). An entry then carries `hobbsOut` / `hobbsIn` and `tachOut` / `tachIn`. Each entry records where its total came from:

| Source of total | How it is calculated       |
| --------------- | -------------------------- |
| Block times     | in − out (airline default) |
| Hobbs           | hobbs in − hobbs out       |
| Typed           | entered directly           |

When a source is present the total is calculated from it and a typed total that disagrees is a validation error. Where an entry has both, the airline profile takes block times and the others the hobbs (as built in step 9f3); an imported total marked as typed stands against either. Tach is recorded but never drives the total. The previous hobbs-in for the same airframe is offered as the next hobbs-out, and a gap or overlap between consecutive entries on one airframe is a note.

### 4.3 Aircraft: airframes, registrations, configurations

This is the part existing logbooks get wrong. They store "tail number → type" as one fixed fact. Here there are three separate things:

```ts
interface AircraftType {
  id: string;                 // ours, e.g. 'CRJ-550' — NOT the ICAO code
  icaoDesignator: string;     // 'CRJ7' (the 550 shares it with the 700)
  make: string; model: string;          // picked from a list, not typed
  category: 'airplane' | 'rotorcraft' | 'glider' | ...;
  class: 'ASEL' | 'AMEL' | 'ASES' | 'AMES' | ...;
  engine: 'piston' | 'turboprop' | 'turbofan' | ...;
  typeRating?: string;        // 'CL-65' — shared by CRJ-200/450/550/700/900
  variantOf?: string;         // 'CRJ-550' → 'CRJ-700', 'CRJ-450' → 'CRJ-200'
  complex: boolean; highPerformance: boolean; taa: boolean;
  pressurized: boolean; retractable: boolean; tailwheel: boolean;
  seats?: number; mtowLb?: number;
}

interface Airframe {
  id: string;
  serialNumber?: string;
  registrations: { tail: string; from?: string; to?: string }[];
  configurations: { typeId: string; from?: string; to?: string }[];
  operatorId?: string;
}

interface TrainingDevice { id: string; name: string; level: 'FFS' | 'FTD' | 'AATD' | 'BATD'; represents?: string; }
```

- An **entry points at an airframe**, not at a tail string. What tail it wore and what type it was are looked up by the entry's date.
- **A conversion is one edit:** "N7xxSK: CRJ-700 until 2025-03-09, CRJ-550 from 2025-03-10". The app shows which existing entries move to the new type, and every report follows automatically. Nothing is re-typed.
- **A re-registration is one edit** too, and the airframe's history stays joined across both tails.
- **Converted variants are always counted separately.** The CRJ-550 (from the CRJ-700) and the coming CRJ-450 (from the CRJ-200) share a certificate and an ICAO designator with their parent, but each is its own type here, linked to the parent by `variantOf`. Reports list them as separate lines next to the parent (§8). Adding two lines is easy; splitting one line after the fact is not.
- **Reports can also group by ICAO designator or by type rating** when an application asks for CL-65 time as one number.
- **Conversion dates can be filled in later.** No CRJ-550 time is logged yet, so this is in place before it is needed. An airframe with no configuration history simply has one type. When dates are found, entering them re-counts any affected entries.
- **Attributes belong to the type, not the tail**, so one CRJ cannot be a turbojet with fixed gear. A per-airframe override exists for real differences (a TAA-equipped 172 among non-TAA ones).
- **Tails are normalised on entry** (trimmed, upper-cased) and are unique per date range.
- A fleet conversion list can be pasted or imported in bulk (tail + effective date), since a company converts many airframes.
- Validation flags entries within a few days of a configuration change for a second look, since the effective date is the easy thing to get wrong.

**Engine types.** The type stores the engine it actually has (turbofan, turbojet, turboprop, turboshaft, piston, electric), as the engine's certificate and both apps do. Reports group engines into the buckets an application asks for (`src/core/aircraft/engines.ts`): _turbojet-powered_ (turbojet and turbofan, the 14 CFR wording for pilot certification) and _turbine_ (every turbine), each labelled in the application's own wording. Decided with the pilot: storing everything as turbojet would lose information that cannot be recovered.

**Screens (milestone 6), from what the pilot likes in LogTen and ForeFlight:**

- Two browsable, editable lists: **Aircraft types** and **Aircraft** (airframes), plus training devices. Each row shows total time and number of flights ("1,324.2 h in 665 flights").
- A type holds type code (with lookup against the built-in type list), make, model, category, class, engine, the attribute flags, a **multi-pilot** flag (the type needs two pilots), and notes.
- An airframe holds its tails and types over time, year, serial number, operator, per-airframe overrides and notes.
- Links between them: a type links to its airframes and to its flights; an airframe to its type and its flights (the logbook, filtered).
- No photos. Later, possibly a simple silhouette icon per type, as flight trackers show.
- No favourite or default flags: defaults for new entries come from the career / employer timeline (§5).

As built: an **Aircraft** screen (`src/app/routes/AircraftRoute.tsx`) for the book being shown, with three lists (types, aircraft, simulators) sorted by time, each with a detail pane: a type's attributes, its aircraft and simulators; an aircraft's type and registrations over time, serial number and differences from its type; a simulator's level and the type it represents. "Show its flights" opens the logbook filtered by type, or by aircraft (`?aircraft=` in the URL, shown as a removable filter).
**Simulators, added aircraft, drawings.** A simulator can be renamed, given its level, the type it represents and notes, or merged into another that is the same device (its sessions move there). An aircraft neither app knows can be added by hand (tail, type, serial number, notes); if a later import brings the same tail, the imported aircraft is kept and what the pilot entered applies to it as an edit. Each type shows a side-view drawing of its general shape, drawn for this app (`src/app/art/silhouettes.ts`): high-wing single, low-wing single, light twin, turboprop, regional jet with rear engines, airliner with engines under the wings, helicopter, plus one for simulators. A type names its drawing in the type list or on its edit form; otherwise it is worked out from class and engine (`silhouetteOf`). More drawings can be added later; the file says how.

**Editing** (`src/core/aircraft/edits.ts`): the pilot's corrections are kept in their own store, apart from the imported books, and applied to every book whenever it is read, so a re-import never loses them. A type edit stores only the fields the pilot changed. An airframe edit replaces its type history and registrations, and sets serial number, TAA and notes. A type history is entered as changes ("converted to CRJ-550 on 2025-03-10"), and the form says how many flights move. A registration naming a tail that the import made into an aircraft of its own folds that aircraft in, moving its flights. A type that does not exist yet is created from the type list, or blank. "Record a fleet conversion" takes a pasted list of tails and dates for one type. "Undo my changes" removes the pilot's edit for that type or aircraft.

**Converted airframes when logging (milestone 9).** Some tails in the logbook have since been converted from CRJ-700 to CRJ-550; the pilot has not yet flown one as a 550. Conversions by date are already supported (milestone 6: an airframe's type history, and a pasted fleet list on the Aircraft screen); what is missing is the dates. When a new entry's type differs from the type its tail last had, the entry form offers to record the conversion from that date.

### 4.4 People, operators, airports

- **Flight numbers** are stored in one form, designator then number with no space (`DL3939`, `SKW5123`, `9E5123`), and shown with or without a space as Settings says (default `DL 3939`). Search finds either form.
- **People** are records with given and family names stored separately (plus the name as first written), referenced by entries with a role. A person is identified by the words of the name in any order, so `Example; Pat`, `Example, Pat` and `Pat Example` are one person. Names are shown last name first by default; Settings switches to first name first. Imports arrive with three name formats ("Last; First", "Last, First", "First Last"); the importer normalises and proposes merges rather than creating three people.
- **Operators** (an airline, a flight school) carry defaults: rule, usual seat, flight-number prefix. They exist mainly to drive profiles and filters.
- **Airports** ship as a bundled read-only table (ident, IATA, name, lat/long, time zone), used for ident equivalence (`LAX` = `KLAX`), local dates, distance (cross-country checks) and day/night calculation. The pilot can add private strips.

---

## 5. Entry profiles

The entry form is not one form. A **profile** decides which fields are shown, which are pre-filled, and which validation rules apply.

|             | Airline (Part 121)                                             | GA (Part 91)                     | Instruction given         | Simulator                  | Ground training                   |
| ----------- | -------------------------------------------------------------- | -------------------------------- | ------------------------- | -------------------------- | --------------------------------- |
| Rule        | 121                                                            | 91                               | 91                        | —                          | —                                 |
| Shown first | flight number, tail, from/to, out/off/on/in, PF/PM, passengers | tail, from/to, total, landings   | tail, student, total      | device, length, approaches | date, length, instructor, remarks |
| Pre-filled  | seat, operator, cross-country, crew from the previous leg      | PIC = total, aircraft last flown | PIC = dual given = total  | —                          | —                                 |
| Derived     | total, night, landings day/night split                         | night if times given             | —                         | —                          | —                                 |
| Hidden      | solo, dual                                                     | flight number                    | flight number, passengers | airports, landings         | everything else                   |

**Employment and flight numbers** (asked for by the pilot, to build with manual entry, milestone 9): a career timeline of employers (operators) with dates, one of them "present". A new entry takes its defaults from the employer on its date: operating rule, seat, crew pattern, and flight-number handling. For a regional carrier that flies under its own code and its partners' codes, the employer holds its own code (SkyWest: `SKW`) and a list of partners (AA, DL, UA, AS); the pilot chooses the partner for a flight or a whole rotation and types only the four digits. Decided (pilot): an entry stores the **operating** flight number with the ICAO designator, as filed on the flight plan (`SKW5123`), plus, for a regional operation, the **marketing** carrier's IATA designator (`DL`). The number itself is shared. Display shows both, either as `SKW(DL)5123` or with the marketing code set small above the operating code (ruby-style); which of the two is a display setting to settle when it is built. A mainline employer has no marketing partner, so a United flight is simply `UAL1234`. The existing logbook holds marketing numbers (`DL 5123`); mapping them onto operating numbers on import (from the employer on that date) is part of this work.

**Pilot flying and go-arounds** (asked for by the pilot, to build with manual entry, milestone 9):

- A **PF** tick. When ticked, the entry gets one takeoff and one landing, each by day or by night from the off and on times at the departure and arrival airports (night counted from an hour after sunset to an hour before sunrise, 14 CFR 61.57(b); `isNightForLandings` in `src/core/time/sun.ts`). Without off/on times, out/in are used; without any times the pilot picks. The counts stay editable for pattern work and touch-and-goes. PM (unticked) means none.
- **Go-arounds**, which other apps leave to the remarks: in the takeoffs-and-landings part of the form, a tick per go-around or missed approach that opens a short text field for the reason. Each is stored as an event (kind: go-around or missed approach; reason), and the existing `goArounds` count follows from them. Imported counts have no reasons and stay counts.

**Decided with the pilot for milestone 9 (2026-11-29):**

- **All four profiles** are built: airline (Part 121), GA (Part 91), instruction given, and simulator (a fifth, ground training, was added on 2026-12-06; see below). The pilot flies airline and occasionally GA and does not instruct, so airline comes first.
- **Employment is the pilot's own data**, entered in Settings: employer, dates, seat and default operating rule (for the present job: SkyWest, `SKW`, captain, Part 121). Underneath sits a list of **airlines** (ICAO and IATA designators, name, and for a regional the partners it flies for), held as data so that a built-in list can ship later, when the app is shared, and the pilot can add or correct entries meanwhile.
- **Flight numbers** follow from it from the start: an entry stores the operating number (`SKW5123`) and the marketing carrier (`DL`). The importer converts the marketing numbers in the existing logbook (`DL 5123`) by the employer on the flight's date and that employer's partners. Both displays are offered as a setting: `SKW(DL)5123` and the marketing code set small above the operating code.
- **Logging is leg by leg** (ACARS gives one end-of-flight report per leg, gone once the next leg starts). **Next leg** starts a new entry from the last one (from = previous to, same tail, same crew); **Return trip** does the same with the airports reversed, for turns back to the hub.
- **Crew:** pilots only by default. Flight attendants are a field that can be switched on; a schedule import may fill it in either way, and it is kept but not shown while switched off. Field visibility is a per-profile setting (the "configurable fields" of the profiles above).
- **Imported flights can be edited and deleted.** A change to an imported flight is kept as the pilot's correction, apart from the imported data, and survives a rebuild.
- **Switching over:** the pilot intends to make this the only logbook once it has proved reliable, and may log in LogTen or ForeFlight in parallel while testing. Until the switch, a flight typed here and the same flight arriving in a later export must be recognised as one flight, not two.
- **iPad only** until the app is stable; phones later, which is when merging two devices becomes necessary.

**As built (milestone 9, step 9a): the contracts in core, no screens yet.**

- `src/core/airlines`: `Airline` and `EmploymentPeriod`, a starter list of US mainline and regional airlines with each regional's partners (`STARTER_AIRLINES`, correctable), `airlineDirectory` (the pilot's airlines over the starter list), `employmentOn(date)`. Flight numbers: `readFlightNumber` (what is typed: `5123` plus a chosen partner, `DL5123`, `SKW5123`), `convertFlightNumber` (an imported marketing number by the employer on its date), `displayFlightNumber` (inline `SKW(DL)5123` or the parts for the stacked style, spaced or joined), `flightNumberSearchForms`. `Entry` gains `marketingCarrier`.
- `src/core/profiles`: the four profiles (five since step 9f2, with ground training) as data: which parts of the form each shows (always, never, or switchable with a default), which durations follow the total, whether night and the PF landing are worked out. `isShown` applies the pilot's switches.
- `src/core/entries`: drafts (`newDraft` with the employer's rule, seat and operator; `nextLeg`; `returnTrip`; `draftFromEntry` for edits) and `finishDraft`, which works out whatever the draft leaves out (total from block or hobbs, local date at departure, PIC or SIC by seat, cross-country and over-50-NM, night time along the great-circle route, PF takeoff and landing by day or night) and never overwrites a typed value; it refuses a draft with missing essentials or times out of order. Corrections to imported entries (`editBetween`, `applyEntryEdits`): only the changed fields, `null` for a cleared one, deletion as `deletedAt`.
- `Entry` gains `events` (go-around or missed approach, with a reason); `goArounds` is their count. Crew gains a `cabin` role for flight attendants.
- `src/core/time`: local clock times (`instantAtLocal`, `instantAfterLocal`, `localMinutesOf`, `utcMinutesOf`, `dayOffset` for +1 markers), correct across daylight-saving changes.
- `src/core/aircraft`: `typeChangeOn` gives the conversion that logging a tail in a new type implies.

**As built (milestone 9, step 9b): storing entries.**

- **Typed entries** (`source.kind: 'manual'`) are written straight into My logbook (`saveEntry` in `src/storage/entries.ts`, through the store's `putInBook`, which creates the book on a device that has none). **Imported entries** are never changed in place: an edit becomes a correction (`entryEdits` in the store, announced like aircraft edits), measured against the entry as imported; undoing every change removes the correction. Deleting leaves a tombstone (`deletedAt`), or for an imported entry a correction that sets it, and can be undone.
- **Reading My logbook** applies aircraft edits, then corrections (`useBook`, `readMainBook`). A correction whose flight has gone from the exports is reported, not dropped.
- **"Build my logbook"** replaces only the entries that came from the exports. Typed entries stay, with the people and aircraft they name; corrections still apply. The audit screen says so.
- **Backup version 2** carries the corrections and the new documents (`employment`, `airlines`, `profileSettings`), and since step 9f1 the training devices added from the entry form (`aircraftEdits.addedDevices`, filled in as empty when a file lacks it); a version 1 file is migrated on reading (`fixtures/backup/v1.json` and `v2.json` are both tested). The restore confirmation counts typed flights and corrections.
- **Drive pruning:** after an upload that keeps a dated copy, copies older than 60 days are moved to Drive's trash, except the first of each month (`backupsToPrune`). Files with other names in the folder are never touched; a failure to prune does not fail the sync.

**As built (milestone 9, step 9c): Settings.**

- **Employment** (`EmploymentSettings`): jobs with airline, first and last day (empty for the present job), usual seat, operating rule, and partners when they differ from the airline's list. Overlapping jobs are allowed and flagged; the later start wins.
- **Airlines** (`AirlineSettings`): the starter list with the pilot's additions and corrections on top, marked "added" or "changed"; a change to a starter airline can be undone.
- **Flight numbers:** besides the spacing, the partner's code is shown on one line (`SKW(DL) 5123`) or set small above the operating number (`FlightNumberText`, a ruby annotation that screen readers hear as the one-line form). The ledger and entry detail use it. Search finds a regional flight by its operating number, its partner's number (`DL5123`, `DL 5123`) or the digits alone. The choice (`app.marketingStyle`) travels in the backup with the other display settings.
- **Entry form** (`EntryFormSettings`): per profile, a switch for each optional part of the form.

**As built (milestone 9, step 9d): the airline entry form.**

- **Where:** "New entry" in the header (`#/log/new`); "Next leg" and "Return trip" in the detail of any flight in My logbook and after each save (`#/log/new?after=<id>&as=next|return`).
- **Sections:** flight (date, flight number with the partner it is sold as, tail with type, from and to with the airport's name), times, flying (seat, PF, the takeoff and landing worked out or typed), approaches and go-arounds, crew, time logged (worked-out values shown as placeholders, any of them typed over), remarks. Optional parts follow the entry-form switches (route, holds, flight attendants).
- **Times** are typed as four digits in UTC or local (the choice is remembered); the other clock is shown under each with +1 or −1 against the logbook date, and the block time below. `resolveClock` in `src/core/entries/clockInput.ts` places the first time on the logbook date and each later one after the one before, so midnight needs no date.
- **Checking:** the form is turned into a draft on every change (`evaluateForm` in `src/app/lib/entryForm.ts`) and `finishDraft` checks it. Once the draft is complete, the validation rules (§6) run on the finished entry as it will stand in My logbook, with any new aircraft, type change and new crew in place (`validateEntry` in `src/core/validation/engine.ts`): entry rules on the entry, logbook rules across the book, keeping only findings that name the entry. Problems and rule errors are listed above Save, which stays off until there are none; warnings and notes are listed under "Worth a look" and do not stop saving. Unknown airports are reported once, by the draft check, not again by the rule. While the airport table loads the form says so and waits rather than calling airports unknown.
- **Aircraft:** a tail the book does not know is added to the aircraft list (aircraft edits, `added`) once its type is chosen. Choosing another type for a known tail offers to record the conversion from the flight's date, which must be confirmed before saving (DESIGN §4.3).
- **Crew:** names are matched to people already in the logbook by their words in any order; new names become new people.
- **Keeping work:** the unsaved entry is kept in the store a moment after each change and comes back when the app is reopened, with "Start over".

**As built (milestone 9, step 9e): edit and delete.**

- **Where:** entry detail in My logbook has **Edit** (`#/log/<id>/edit`) and, at the foot, **Delete…** with a confirmation in place. A deleted entry stays open in the detail, marked "Deleted", with **Bring it back** (`restoreEntry`); once closed it is gone from lists, totals and reports, like any tombstone. Other books (the two imports) cannot be changed here; they are fixed in the apps.
- **Which entries:** editing uses the entry's profile (`profileFor`). Since step 9f4 every profile has a form, so every entry of My logbook can be edited (`hasForm`) and deleted.
- **Opened and saved untouched, an entry does not change** (`formFromEntry` in `src/app/lib/entryForm.ts`). Each part of the form left as it was keeps the entry's stored values rather than reading the form again: flight number (an unconverted imported `DL5123` stays as it is until the field is changed), aircraft, airports, times, seat, PF, approaches (with their notes), go-arounds, holds, route, remarks, crew. Durations and landings are typed into the form only where the stored value differs from what the form would work out, so a change of times or airports still updates the rest; a time that was the whole old total follows a new total. Durations the airline form does not show (dual, solo, 50 NM cross-country) are carried as stored. Save reads **No changes** until something changes. This is tested on every flight of the fixture exports (`entryForm.roundtrip.test.ts`).
- **The total:** a total worked out from block times is worked out again. An imported total is typed (and may be rounded to a tenth), so it stands while the times do; changed times give a new total from them, and the form says "The total changes from … to …". Where a typed total disagrees with the block times, the form says so and offers **Use the block time** (the 21.8 h-for-a-2.3 h-leg case). `finishDraft` accepts a typed total when the entry says its total was typed.
- **Checking:** as for a new entry (§6): errors keep Save off, warnings are listed. `validateEntry` replaces the entry with its edit, so it is not compared with itself.
- **Saving:** `saveEntry`. A typed entry is rewritten; an imported one gets a correction holding only the changed fields, kept apart from the import so "Build my logbook" keeps it, and an edit that puts every field back removes the correction. The screen says which happened. Unsaved changes are kept apart from a new entry's draft (`entry.editDraft`), and come back only while the entry is as it was when they were made.

**Decided with the pilot for step 9f (2026-12-06).**

- **Five profiles.** Ground training gets its own profile and form (`kind: 'ground'`): date, length (`groundTraining`), instructor, and remarks. It is simple enough to be the smallest form. `profileFor` gives a ground session this profile.
- **Choosing the profile.** A switch at the top of the entry form, starting from the employer on the entry's date (airline when the job is an airline's, GA otherwise). **Next leg** and **Return trip** keep the previous entry's profile. Editing opens on the entry's profile (`profileFor`); the switch then moves only between the three flight profiles (airline, GA, instruction), which share `kind: 'flight'`, since turning a flight into a simulator or ground session is a different entry. Later, **New entry** itself offers the choice of profile, and the switch stays for changing one's mind.
- **No lesson type.** The instruction profile drops it; what was taught goes in the remarks.
- **A new training device is added from the form**, the same way as a new tail: a device the book does not know is added to the Aircraft screen's simulators (with its level and the type it represents) through the aircraft edits, so it survives a rebuild.
- **One slice each.** The forms are built one at a time, each its own pull request: simulator, then ground training, then GA (with hobbs and tach), then instruction given.

**As built (milestone 9, step 9f1): the simulator form.**

- **The profile switch** sits under the title of a new entry: **Airline leg** or **Simulator** at first (`FORM_PROFILES` in `src/app/lib/entryForm.ts`), with GA, instruction and ground added as their forms arrive. A new entry started as an airline leg until the GA form came (step 9f3). Switching keeps the date and starts the rest afresh. Next leg, Return trip and editing show no switch: the entry's profile stands.
- **Session:** date, device and session length; then approaches (an airport only where one is typed) and holds; people (an instructor; other pilots when switched on in Settings); simulated instrument and dual received; remarks. The session has no flight time (`total` 0) and no rule from the job: a new one is `other`, an imported one keeps what the import gave.
- **Devices:** the device is typed by name and matched to the book's simulators in any case; its level and the type it represents are shown beside it. A name the book does not know asks for its level (and, optionally, the type it represents), and the device is added on saving through the aircraft edits (`addedDevices`, `newDevice`); if a later import brings a device with the same name, the imported one is kept and what was entered applies to it as an edit.
- **Checking:** the session length is required; the rules check simulated instrument and dual received against it (`component-exceeds-total`), with any new device in place.
- **Editing an imported session** keeps what the form does not show as it was: airports, landings logged in a full flight simulator, approach notes (`SIMULATOR_KEYS`). The fixture sessions are in the round-trip test.
- **After saving:** **Another session** starts the next one on the same device with the same people; the detail of a session offers **Next session** (no return trip).

**As built (milestone 9, step 9f2): the ground form.**

- **A fifth profile**, `ground` (`kind: 'ground'`): only the instructor is shown, and nothing is switchable, so Settings → Entry form lists no switches for it. `profileFor` gives a ground session this profile.
- **Session:** date and session length (`groundTraining`, required); people (an instructor); remarks. No approaches, holds or other times; like a simulator session it has no flight time and gets no rule from the job (`other`).
- **The switch** under a new entry's title reads **Airline leg**, **Simulator** or **Ground**. **Another session** after saving, and **Next session** in a session's detail, start the next one with the same people.
- **Editing an imported session** keeps anything else the import gave as it was (`GROUND_KEYS`); the fixture sessions are in the round-trip test.

**Fields (decided with the pilot, 2026-12-06).** The pilot's custom columns were stand-ins for fields the old apps lacked or had natively:

- **Passenger count** is a built-in field (both apps have it natively; the exports carry it as `flight_paxCount` and `Passenger Count`). It is on the airline form by default, and switchable on GA.
- **Flag** is a built-in toggle for flights of note, with a logbook filter so they can be found quickly (ForeFlight's native `Flag`).
- **Level of instruction.** On an instruction flight, ticks for **Private**, **Instrument** and **Commercial** say what the dual given was towards; single- or multi-engine, land or sea comes from the aircraft's type. These replace the custom `DG-PPL` / `DG-IRA` / `DG-CPL` durations: on import a level is ticked where its column has time, and a value that is not the whole dual given is reported rather than guessed. Built with the instruction form (step 9f4).
- **Event marks** (long term): flight review, instrument proficiency check, checkride, and similar, as toggles on an entry, first for filtering and searching (LogTen has these; ForeFlight a few), and later to work out currency from them.
- **Fully custom fields** (later): the pilot defines a name and a type (duration, count, toggle, text) and which profiles show it, for personal tracking.

**As built (milestone 9, step 9f3): the GA form.**

- **Starting profile:** a new entry starts as an airline leg when the job on today's date flies under Part 121 or 135, and as a GA flight otherwise (`startingProfile`). The switch reads **Airline leg**, **GA**, **Simulator** or **Ground**.
- **Flight:** date, tail (a new GA flight starts in the aircraft last flown GA, `lastFlown`), type, from, to, route. No flight number (shown only if an entry has one), and the rule is the profile's (Part 91), never the job's, so no operator either.
- **Times and meters:** block times, hobbs and tach are switched off by default (Settings → Entry form) and shown whenever an entry has them. Readings are typed in hours and tenths (`parseMeter`, stored in tenths). A blank out reading takes the reading the same aircraft's last flight ended on (`previousMeters`), shown as its placeholder, and the form says so beside the hobbs time.
- **The total is typed**, or comes from the hobbs, or else from block times (`finishDraft`: the hobbs comes first on every profile but the airline's). A typed total the hobbs disagrees with is an error, unless the entry says its total was typed (an import). PIC and cross-country follow the total; night is worked out when there are times. The Time logged section types the total, with what the readings give as its placeholder, and adds solo.
- **Flying:** no seat (PIC by default; shown when an entry was SIC) and no PF: takeoffs and landings are typed, in the same grid the airline form opens with **Change**.
- **People:** other pilots (switchable), and passengers when switched on, as **+ Passenger**.
- **Editing switches between flight profiles.** Opening a flight shows **Airline leg** / **GA**; switching sets the entry's rule (Part 91 for GA; the job's 121 or 135, else 121, for airline) and starts the form again from the entry. Switching back gives the entry as it was. A total typed on the GA form that differs from what the hobbs or block times give is typed into the form, so it is kept (`formFromEntry`).
- **Checking:** the rules as for any entry; the fixture flights go through the GA form with their own rules in the round-trip test, as well as through the airline form as Part 121.

**As built (milestone 9, step 9f4): the instruction form.**

- **A flight with dual given** takes this profile (`profileFor`). The form is the GA form's, with **Instruction** on the switch, a **+ Student** button in place of + Instructor, and an **Instruction given** section of ticks: **Private**, **Instrument**, **Commercial** (`Entry.instructionLevels`, kept in that order, absent when none is ticked). A new instruction flight starts in the aircraft last flown GA or instructing.
- **Time logged:** the total is typed (or comes from the hobbs or block times), and PIC and dual given follow it; night, cross-country and instrument time can be typed. Dual given of zero is an error on this form: such a flight belongs on GA.
- **Next leg** keeps the student and the ticked levels.
- **Editing** switches between Airline leg, GA and Instruction. Taking a flight to Instruction makes all of it dual given; taking it away clears the dual given and the levels. Switching back gives the entry as it was.
- **Import:** the dual-given custom columns become ticks as the logbook is built (`levelsFromCustom` in `src/core/importers/levels.ts`): a level is ticked where its column has time. A value that is not the whole dual given, or time on a flight with no dual given, is a conversion note (`instruction-level`). A book built before this step still carries the values in `custom` until **Rebuild my logbook**.
- **Reports:** three built-in columns, **DG-PPL**, **DG-IRA** and **DG-CPL** (`dualGivenPrivate`, `dualGivenInstrument`, `dualGivenCommercial`), each the whole dual given of the flights ticked with that level. A saved layout's old custom columns (`custom:dualGivenPPL` …) are read as these (`completeLayout`), and the three are no longer custom fields.
- **Entry detail** lists the levels under Time.
- The fixture instruction flights go through the instruction form in the round-trip test.

**As built (milestone 9, step 9g): flight numbers and parallel logging, on "Build my logbook".**

- **Marketing flight numbers are converted** by the employer on each flight's date (`convertEntryFlightNumbers` in `src/core/airlines`, using `convertFlightNumber`): `DL5123` flown at SkyWest becomes `SKW5123` marketed by DL, and bare digits become the employer's own number. Only airline flights (Part 121 or 135) are converted, so a number on a GA flight is never read as an airline's. The two imported books stay as exported; only My logbook is converted, so the audit compares the exports as they are.
- **A flight typed here and also in an export counts once, as typed** (decided in this step; DESIGN "Switching over"). The pilot is moving to this app, so what was typed here (from ACARS, at the time) stands, and the exported copy is left out of My logbook. The typed entry records the import it stands for (`Entry.linkedImportId`), so later builds keep the pair whatever is changed on either side.
- **Same flight:** same kind and date; for a flight, the same aircraft (when both name one) and airports, and out times within 5 minutes, or, without out times on both, totals within 6 minutes; for a simulator session, the same device and a session length within 6 minutes; for ground training, the length (`linkTypedToImported` in `src/core/entries/links.ts`). Pairs are one to one, the closest first.
- **Deleting** the typed entry lets the exported one back in on the next build (the detail's delete confirmation says so).
- **What the build says:** how many flight numbers were converted, how many typed entries were linked, and each linked flight whose total differs between the two, under My logbook on the Audit screen. The detail of a linked entry says it is also in an export.

**As built (milestone 9, step 9h): passenger count, the flag and event marks.**

- **Entry fields:** `passengerCount` (absent when none), `flagged` (true or absent) and `marks`, in the order **Flight review**, **Instrument proficiency check**, **Checkride**, **PIC proficiency check (61.58)** (`ENTRY_MARKS`; absent when none). The flag is the pilot's own and has nothing to do with validation findings ("With findings").
- **The form:** **Passenger count** under Crew, a switch of its own (`passengerCount`): on for airline legs, off for GA, never on the instruction, simulator or ground forms; shown whenever an entry has one. A **Flag** section after the remarks holds the **Flagged** tick on every form, and the event marks where the switch `marks` is on: GA, instruction and simulator by default, airline when switched on, never ground. None of them carries to the next leg. A whole number of passengers is required; zero is the same as blank.
- **Finding them:** a **Marks** filter on the logbook (Flagged and each mark, any of them; `mark=` in the URL, `EntryFilter.marks`), and search matches the marks by name (`checkride`, `proficiency`).
- **Entry detail:** a **Passengers and marks** section.
- **Import:** the presets read LogTen's `flight_paxCount`, `flight_review` and `flight_instrumentProficiencyCheck`, and ForeFlight's `Passenger Count`, `Flag`, `Flight Review (FAA)`, `IPC (FAA)`, `Checkride (FAA)` and `FAA 61.58 (FAA)` (ForeFlight's own columns, not custom ones, which its importer now maps by exact header) into `custom`, so the audit compares them like any other field. As the logbook is built `builtInsFromCustom` moves them into the entry's fields; a count that is not a whole number, or a toggle that is not yes or no, stays in `custom` with a conversion note (`custom-field`). A book built before this step keeps them in `custom` until **Rebuild my logbook**.
- **Reports:** built-in columns **Pax** (passengers carried, added up) and **Flag** (flagged flights, counted), off by default; a saved layout's `custom:passengerCount` and `custom:flag` are read as these. The pilot's custom field list is now empty, until fully custom fields arrive.
- **Not yet:** currency from the marks (below, "Later"), and ForeFlight's `NVG Proficiency (FAA)`, which this pilot does not use.

**As built (milestone 9, the small additions).**

- **Sync in the header.** Beside **New entry**, a short line says how Drive sync stands, and links to Settings: **Synced 14:05** (a date when it was not today), **Syncing…**, **Not syncing** (signed out: the sign-in lasts an hour, so this is what the pilot sees most after a break), **Sync waiting** (a choice is waiting in Settings) or **Sync failed**, with the reason as its tooltip. It is not shown in a build without Google sign-in.
- **Errors after an import or a build.** The import result, and My logbook on the Audit screen, say how many entries the checks find errors in, or that they find none, with **Show them**: the logbook opens on that book with **With errors** on.
- **With errors** is a logbook filter of its own (`errors=1` in the URL), beside **With findings**, which keeps warnings and notes too.

**As built (after milestone 9): nothing typed is lost, and a wrong leg is not saved** (2026-12-27, from a review of the form). This replaces what 9d, 9e and 9f3 say about unsaved entries, the PF tick and the list above Save.

- **What is kept** (`src/app/lib/entryDrafts.ts`): a form is kept only once something is typed in it, so an untouched one never comes back with an old date. `entry.draft` holds the form on screen, the forms typed in and left for another kind of entry (`others`), and the leg a Next leg or Return trip started from (`origin`). It is written 400 ms after a change, and at once when the form or the app is left. Older copies are still read.
- **Switching kind** sets aside what was typed; switching back returns it, and the form says so meanwhile. This holds while editing too, so going back to an entry's own profile gives the entry with the changes made there, not the entry as stored. Saving one kind keeps the others.
- **Next leg and Return trip** come back after a reload. If another entry is unfinished, the pilot chooses between finishing and discarding it; it is never overwritten silently.
- **Unsaved edits** are kept per entry (`entry.editDraft`, by entry id).
- **An airline leg needs an arrival airport and PF or PM** (`Profile.legComplete`). PF is a choice of **Pilot flying** or **Pilot monitoring** with neither chosen at first. A return to the departure airport is logged by typing it again. An imported leg stored without either can still be edited without supplying it (`DraftContext.stored`). GA flights without an arrival airport remain local flights.
- **Times out of order** are an error. A clock time earlier than the one before means the next day, but where that makes a taxi of over 12 hours or a flight of over 20 (`resolveClock`), it is a mistake: "Off is earlier than Out. Check both times."
- **Beside Save:** what is not filled in yet is one line ("Still needed: …", `DraftProblem.needs`), and only mistakes are listed in red. A half-typed time or tail is not a mistake until the field is left. Warnings and notes take one line, opened by tapping it, so the bar does not cover the fields.
- **Findings give durations as H:MM** everywhere, so two times said to differ never read the same.

**Later, for when the app is used by others** (recorded 2026-12-06, not scheduled):

- **Training progressions.** Ground and flight training sessions tied to a progression towards a certificate or rating, as part of a larger **Career** section (which today holds employment).
- **Currency tracking** from event marks, landings and approaches (flight review, IPC, 90-day passenger currency, instrument currency).
- **Fully custom fields**, as above.
- **A choice of profile on New entry**, as above.

Profiles are data, not code, so a new kind of flying (Part 135, a second airline) is a new profile, not a new screen. Night time and the day/night split of landings are computed from times and airport positions whenever those are known, and can be overridden.

---

## 6. Validation

A rule is a pure function: given an entry and its context (the airframe, neighbouring entries, settings), it returns zero or more findings.

```ts
interface Finding {
  ruleId: string;
  severity: 'error' | 'warning' | 'note';
  fields: string[];
  message: string;
  fix?: Suggestion;
}
```

- **Error** — cannot be true. Blocks saving a new entry, and saving an edit to any entry (decided with the pilot 2026-12-06): the form shows the error and Save stays off until it is fixed, even when the error was already there and the edit is about something else. There is no override. Imported entries arrive with their errors; the import should point them out so they are fixed early, and until then they are shown in the logbook. The entry form does this for new entries and for edits (§5 "step 9d" and "step 9e").
- **Warning** — unlikely. Saved, but listed until fixed or acknowledged.
- **Note** — incomplete or worth a look.

Acknowledging a warning records it on the entry, so it stays quiet but remains visible in an audit view. Rules run on entry, on import, and across the whole logbook on demand.

Starting rule set:

**Within one entry**

- No component time (PIC, SIC, night, instrument, dual, solo, cross-country) exceeds total.
- PIC and SIC are not both logged for the same time, except where a profile allows it.
- Solo requires no other crew and PIC = solo.
- Dual given requires PIC; dual received requires an instructor named.
- Total equals in − out when both are present; airborne time (on − off) is less than block time; out ≤ off ≤ on ≤ in.
- Takeoffs and landings: on a leg from A to B flown as pilot flying, at least one of each; totals plausible for the duration (99 takeoffs and 1 landing is an error; 12 landings in 1.0 h is a warning). Pilot-monitoring legs may have none.
- Night landings require some night time, or a landing time after dark at that airport.
- Approaches or holds require instrument time (actual or simulated), or a simulator entry. Warning, not error.
- Actual + simulated instrument ≤ total.
- Cross-country over 50 NM requires the airports to be more than 50 NM apart.
- Duration plausible for the type and distance (catches 21.8 h in a CRJ, or a 20-minute LAX–JFK).
- From / to are known airports; aircraft exists and was in service on that date.
- Airline profile: flight number present, crew present, rule is 121.

**Across entries**

- Same airframe, overlapping times.
- The pilot in two places at once.
- A leg's departure airport differs from the previous leg's arrival on the same duty day (note).
- Likely duplicates (same date, airframe, airports, and time).
- Entry dated within a few days of that airframe's configuration or registration change.

**Across the logbook**

- Aircraft types with inconsistent attributes; airframes never flown; people who look like the same person.

Each rule has an id, a test file, and a one-line explanation the UI can show. Rules can be switched off individually.

---

## 7. Import, audit and merge

This is the first thing to be built, because it produces the clean logbook everything else needs and is useful on day one while both old apps stay in use.

### 7.1 Stages

```
 LogTen .txt ──► parse ──┐
                         ├──► normalise ──► match ──► diff ──► resolve ──► canonical entries
 ForeFlight .csv ► parse ┘        │            │         │         │
                                  ▼            ▼         ▼         ▼
                            raw rows kept   pairs +   field-level  decisions
                            verbatim        orphans   differences  saved
```

1. **Parse.** One adapter per source. It knows the file's quirks (LogTen: padded header names, quoted multi-line cells, thousands separators; ForeFlight: two stacked tables, CRLF, structured `a;b;c` cells) and nothing else. Every raw row is kept verbatim with its line number.
2. **Normalise** into a common shape: minutes, UTC instants, canonical airport idents, trimmed tails, structured approaches, people split from roles. Each normalisation is a named, tested step and is recorded on the row, so the audit can say "these differ only because of trailing whitespace".
3. **Match** rows one-to-one, in tiers of decreasing strictness: exact (date, tail, from, to, out time) → date off by a day or more with identical times → same day and route with a different tail → same day and time with a different route. Each pair records its tier; anything below the first tier is shown for confirmation. Unmatched rows on either side are "orphans".
4. **Diff** every comparable field of each pair, and classify each difference: _equivalent_ (same value, different representation), _systematic_ (a known pattern such as 0.1 h rounding), or _real_.
5. **Resolve.** The pilot picks a value per real difference: LogTen's, ForeFlight's, or a typed one. Systematic classes can be resolved in bulk ("for all 412 rounding differences, keep the more precise value"). Orphans are kept, dropped, or matched by hand.
6. **Produce canonical entries**, run the full validation rule set over them, and list what it finds.

### 7.2 Decisions are saved

Each resolution is stored against a fingerprint of the two raw rows. Importing a fresher export three months later replays every earlier decision automatically and asks only about what is new or changed. This is what makes "run alongside for a while" workable: the audit becomes a five-minute monthly check instead of a side-by-side read.

How this is built (`src/core/reconcile/types.ts` holds the contract, `resolve.ts` the logic):

- **A fingerprint** is a hash of a row's source and every non-empty cell, so it does not depend on the row's position in the file or on how the importer reads it.
- **Three kinds of decision.** A _pair_ decision holds the choice per field for one pair of rows (that side, the other side, both for crew and remarks, or a typed value), and whether the pairing itself is confirmed, rejected, or was made by hand. An _orphan_ decision keeps or drops a row that is in one app only. A _bulk_ decision is one rule for a whole pattern ("rounding: keep the more precise", "blank on one side: take the value that is there"), optionally limited to one field. A pair's own choice beats a field's rule, which beats a pattern's rule.
- **Nothing is settled silently**, with two exceptions the pilot asked for. Only _equivalent_ differences resolve without a decision, except that rounding differences keep the more precise value (LogTen's hundredths over ForeFlight's tenths) and a flight number that only one app has is taken from that app (ForeFlight has no flight-number field). These are marked _automatic_, are counted on the overview, and a rule or a choice on the flight still overrides them. Other blank-on-one-side differences wait for a bulk rule. Until a field is decided, the merged entry shows LogTen's value (side `a`) and the field is counted as open; undecided orphans are kept. The merged logbook is therefore always complete, and the open counts say whether it is final.
- **Each field choice remembers the difference it was made on.** If either app's value for that field later changes, the choice no longer applies and the field is asked about again.
- **Replay survives an edit to one row.** When one row of a pair has been edited (so its fingerprint changed) and the other has not, the earlier decision still applies to the fields whose difference is unchanged. Decisions that match nothing are reported as stale, not deleted.
- **Landing counts are decided as one unit**, because the two apps count landings differently and their individual numbers cannot be mixed.
- **The merged logbook** is rebuilt from the two stored files plus the decisions every time (`toMergedLogbook`). Its entry ids come from the LogTen row's fingerprint, so an entry keeps its id (and its acknowledged findings) across rebuilds until that row is edited in LogTen.
- **The source files are stored as text** in the browser and parsed again for each audit, so an importer fix reaches the audit without re-importing.

### 7.3 The audit screen

A table of pairs, filterable by difference class, field, year, aircraft type and rule. Selecting a pair shows the two rows side by side with differing fields highlighted, and the validation findings for each candidate value. A summary at the top shows grand totals per source and the running total of the merged logbook, so the pilot can see the numbers converge.

As built: the list of flights to review sits beside either an overview (what is open, totals, rules, the build button) or one flight. On a narrow screen the overview sits above the list and a flight opens as a full-screen sheet. The list shows only flights that differ in meaning, need their pairing confirmed, or are in one app only; it filters by "to do", "decided by you" and by the field that differs. Rules for whole groups are: rounding (keep the more precise), blank in one app (take what is there), and, for remarks, crew and route only, one choice for every real difference in that field, because those never change a total. "My logbook" is written only when the pilot presses the build button; it may be built while things are open.

**Takeoffs and landings are decided together.** Every takeoff needs a landing, so the choice is one unit (`takeoffsLandings`): both apps' day and night takeoffs and landings are shown side by side, with the touch-and-goes and a warning when a side's takeoffs and landings do not add up. Where the evidence points one way the screen suggests a side (`src/core/reconcile/suggest.ts`), in this order: on a pilot-flying leg with clock times, the side with exactly one takeoff and one landing, each by day or night as the sun was; on a pilot-monitoring leg, the side with none; the only side whose takeoffs and landings add up; on a pilot-flying leg, the only side with any. A rule "take the suggested one" settles every suggestion at once and leaves the rest open.

**Pairing by hand.** A one-app-only entry offers "It is the same flight as an entry in the other app": every unpaired row of the other app, nearest date first, plus rows already paired within a day of it (pairing with one of those makes its old partner one-app-only). A hand-made pair shows as such and can be unpaired. In the list, the arrow keys, Home and End move between flights; on a wide screen the flight opens beside the list as the cursor moves.

**Fix in the apps.** Once the pilot overrules an app on a field (a choice on the flight, or a rule for one field's real differences), that app's row is listed with what to change: the row as the app has it (its own date, flight number, tail, route and out time) and each field's current and wanted value. Kept one-app-only entries are listed as entries to add to the other app; left-out ones as entries to delete. Rounding and blanks are how the apps store things, not mistakes, and are not listed. When the app is corrected and its export imported again, the difference disappears and so does the row.

Crew are compared person by person: the same people where one app gives someone more roles (LogTen lists one person as both PIC and instructor; ForeFlight holds one role each) are the same crew written differently, and the merged entry keeps the fuller list.

Two more comparisons were loosened after seeing the real exports: remarks compare without case and punctuation, and remarks that contain the other app's whole text count as the other app missing something (ForeFlight comments carry the flight number); routes compare by waypoint, whatever the separators.

### 7.4 Filling in the operating rule

Neither source records the rule reliably. On import, the app proposes one per entry from the evidence (explicit flag → airline type + SIC + flight number or crew → otherwise 91), groups the proposals ("118 unflagged CRJ legs, 2022-12 to 2023-07: mark as Part 121?"), and applies them only when confirmed.

As built (`src/core/reconcile/rules.ts`): a merged flight is _stated_ when either app marks it, and otherwise _open_. Open flights are grouped into proposals. Airline evidence is a turbine aircraft, a flight number, and either SIC time or a named PIC or SIC; those flights are proposed as Part 121, one group per type code. Everything else is proposed as Part 91, grouped by engine kind, so a jet with no airline evidence stands apart. Confirming a group stores one decision per flight (keyed by the flight's LogTen row), not a standing rule, so a flight that first appears in a later export is proposed again. One flight can be marked differently from its group. Simulator and ground sessions are not operated under a rule and are never asked about. The rules stay 91 / 121 / 135 / other: instruction under Part 141 is still operated under Part 91.

### 7.5 Aircraft on import

Aircraft from both sources are merged into airframes by normalised tail: LogTen's description of an aircraft is used and ForeFlight fills in what LogTen leaves blank. Type spellings are mapped onto the built-in type list (`src/core/aircraft/catalog.ts`). Conversions are not in either export and are entered afterwards (§4.3).

As built: LogTen writes the model (`C-172S`, `PA-28R-201`), ForeFlight the ICAO designator plus a model text (`C172`, "172S Skyhawk"). A code that names one listed type maps to it; an ICAO designator shared by several types is resolved by the model text, and for the CRJs falls back to the original type (CRJ-700, not the converted CRJ-550). A listed type's attributes come from the list, not the source; the one per-airframe exception is TAA, which depends on the avionics fitted. Each attribute the list overrode is reported as a conversion note. On the real exports both apps now produce the same 16 types. Jets are not marked complex or high performance: 14 CFR 61.1 defines both by propeller and horsepower. An unlisted type keeps the source's code, as before.

### 7.6 Privacy of real data

Real exports contain other people's names. They live only in the git-ignored `data/` directory. Tests use small synthetic fixtures written to reproduce each quirk found in the real files.

---

## 8. Experience report

The first version reproduces the content of ForeFlight's Experience Report, whose strength is the fine breakdown by class and by type. Every section, row and column can be switched off, and anything that is entirely zero is hidden unless asked for (ForeFlight always prints NVG columns; this report will not).

### 8.1 Sections (from the ForeFlight sample)

| Section                         | Rows                                                              | Columns                                                                                                                                         |
| ------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Header                          | —                                                                 | Name, period covered ("All Time" or a date range)                                                                                               |
| Certificates                    | Each certificate with its ratings and type ratings; medical class | —                                                                                                                                               |
| Flight tags                     | Last flight review, last IPC                                      | date                                                                                                                                            |
| Aircraft characteristic         | Complex, TAA, high performance, retract, turbine                  | total                                                                                                                                           |
| Category / class                | AMEL, ASEL, …                                                     | total, PIC                                                                                                                                      |
| Engine type                     | Turbofan, piston, …                                               | total, PIC                                                                                                                                      |
| Simulator (by device level)     | AATD, BATD, FFS, FTD                                              | simulated flight, simulated instrument                                                                                                          |
| **Experience by aircraft type** | One per type, with flight count, plus totals                      | total time, day landings, night landings, all landings, PIC, SIC, XC, actual instrument, simulated instrument, night, dual given, dual received |
| Simulator by type represented   | One per type, with session count, plus totals                     | simulated flight, simulated instrument, dual given, dual received                                                                               |
| Custom fields by aircraft type  | One per type, plus totals                                         | one column per custom field                                                                                                                     |

Certificates, medical, flight review and IPC dates are typed into a small profile page for now; they are printed, not tracked.

### 8.2 Changes from ForeFlight

- **Show / hide anything.** Sections, columns and rows are individually switchable, and the choices are saved as named layouts ("Airline application", "Insurance renewal").
- **Empty columns and rows disappear** by default.
- **Converted variants are sub-lines.** CRJ-700 and CRJ-550 are separate rows, shown together with an optional combined line above them; the same for CRJ-200 and CRJ-450 (figures below are made up):

  ```
  CRJ-700 family      739 flights   1,420.5
     CRJ-700          565 flights   1,106.0
     CRJ-550          174 flights     314.5
  ```

  ForeFlight groups by ICAO code and so cannot separate them.

- **Types are our types, not ICAO codes**, so `C172` can stay one line or be opened into 172R / 172S when wanted.
- **Operating rule as a dimension.** A Part 121 / Part 91 split is available as a section of its own and as a filter on the whole report.
- **Extra columns available** (off by default): turbine PIC, multi-engine PIC, PIC cross-country, night PIC, approaches, holds.
- **Period.** All time, a date range, or a set of standard look-backs (30 / 90 days, 6 / 12 / 24 months) side by side.
- **Custom fields sit where they belong.** Duration fields (DG-PPL, DG-IRA, DG-CPL, XC over 50 NM; built-in columns since step 9f4) can be columns in the main experience table instead of a separate table. Toggles and counts (flag, passenger count; built-in columns since step 9h) are off by default, since a sum of passenger counts is rarely wanted.
- **Every number can be tapped** to list the entries behind it.
- **Rounding** is a report option (per flight, as ForeFlight does, or once on the total) and is printed on the report.
- **Output:** on screen, print / PDF (landscape, as the sample), and CSV.

Reports are pure functions in core: entries and a layout in, a set of tables out. The UI and the PDF only draw the tables.

### 8.3 As built (milestone 7)

`experienceReport(logbook, index, layout, { today, customFields })` in `src/core/reports` returns sections of rows and columns; every cell holds minutes or a count plus the ids of the entries behind it. The contract is `src/core/reports/types.ts`.

- **Sections**, in print order: recent experience (look-backs), aircraft characteristics, category and class, engine type, operating rule, experience by aircraft type, simulators by device level, simulators by type represented. There is no separate custom-fields table: custom durations, counts and toggles are columns any flight section can show (a toggle counts the flights where it is set).
- **What counts where.** Flight sections count flights only, under the type the airframe had that day; simulator sections count simulator sessions only; ground sessions and deleted entries appear nowhere. A simulator whose represented type the book has no record of (ForeFlight's bare `C172`) is listed under that code.
- **Landings.** "Day landings" and "night landings" include touch-and-goes. Full-stop day and night landings are separate columns, off by default; ForeFlight's report prints full-stop counts under "day" and "night".
- **Derived columns**, worked out per flight (agreed with the pilot): PIC night is the smaller of PIC and night; PIC cross-country and PIC instrument likewise; PIC turbine and PIC multi-engine are PIC time in such an aircraft.
- **Characteristics** use the airframe's override (TAA) before the type. Turbine and turbojet-powered are the engine buckets of §4.3. Rows overlap, so this section and the look-backs have no total row.
- **Type grouping**: our types (default), ICAO designator or type rating. With our types, a converted variant is a sub-line under its parent, or both sit under a "CRJ-700 family" line when that option is on; the family line is never added into the total.
- **Rounding**: "once on each total" (exact minutes added) or "each flight to a tenth first", as ForeFlight does. The report states which. Hours are shown to a tenth, rounded half up, on screen and in the CSV alike.
- **Period and look-backs.** The report covers all time or a date range (both ends inclusive). Recent experience counts back from an "as of" date (the range's end, else today): 90 days is that day and the 89 before it; 12 months starts the day after the same date a year earlier. Look-backs ignore the report's period but follow its rule filter. A zero look-back is still printed.
- **Rule filter** limits flights to chosen rules; simulator sessions are never filtered by rule.
- **Hiding.** Sections, columns and rows are switched in the layout panel. All-zero rows and columns are dropped unless asked for. A hidden row still counts toward its section's total, which is the pilot's real total.
- **Layouts.** Three built in: "Everything", "Airline application" (family lines, PIC turbine and multi-engine in recent experience) and "Like ForeFlight" (ICAO grouping, per-flight rounding, full-stop landings, for checking against ForeFlight's own report). The pilot's own are saved by name in the `profile` table; the layout being looked at is remembered in settings.
- **Tapping a number** opens the logbook on just those entries, shown as a removable "Report: CRJ-700 · PIC" filter. The list is held in memory, so it is gone after a reload (agreed with the pilot).
- **Header.** Name, certificates with ratings, medical class and date, last flight review and IPC are typed in Settings and printed at the top; nothing there is tracked.
- **Output.** Print or PDF from the browser: a landscape print stylesheet places recent experience on top, the six small tables in one band, and the type table below, which fits one page for this logbook. CSV: one block per section with the same header lines.
- `npm run report -- <logten|foreflight> <file> [--layout full|airline|foreflight] [--from D] [--to D]` prints the report from the command line (hours and counts only).

Checked against ForeFlight's own Experience Report of 2 June 2024: with the "Like ForeFlight" layout and the period ending that day, the ForeFlight book reproduces every figure of the type table, category and class, engine type and both simulator tables. Complex (150.5 vs 152.4) and retractable (579.9 vs 567.0) differ because the built-in type list corrected ForeFlight's aircraft attributes (§7.5).

---

## 9. Export

- **ForeFlight CSV** in its import-template layout, so ForeFlight's logbook can be refreshed from this one while it remains the EFB.
- **LogTen tab-delimited**, while LogTen is still in use.
- **Plain CSV and JSON** of everything. The JSON is the backup file (§3.3), built in milestone 8.
- **Printable logbook pages** (later).

Export adapters are the importers' mirror images and are tested by round trip: export → import → identical entries.

---

## 10. Later: schedule import and voice entry

Neither is built in the first version. One decision now keeps both cheap: **every way of creating an entry produces a draft, and every draft goes through the same review screen and the same validation.**

```ts
interface DraftEntry {
  fields: Partial<Entry>;
  confidence: Record<string, number>;
  origin: 'manual' | 'schedule' | 'voice' | 'import';
  raw?: unknown;
}
```

- **Schedule import** turns a pairing into draft legs (date, flight number, airports, scheduled times, crew). After the flight the pilot opens the draft and supplies only what the schedule could not know: actual times, tail, who flew, approaches. The source format is not chosen yet; it will be one more adapter.
- **Voice entry** turns a spoken debrief ("Skywest 3412, 788 Sierra Kilo, out at 1514, off at 46, on 1647, in 51, my leg, RNAV 28 left") into a draft with a confidence per field. Low-confidence fields are highlighted on the review screen. The grammar is small and domain-specific, which makes it tractable; speech-to-text quality on iPad Safari is the unknown, and may require a small server-side transcription call.
- Because drafts carry partial data, a schedule draft and a voice draft for the same leg can be merged.

---

## 11. Build order

Milestones 0 to 7 are done: the import screen and logbook ledger (§11.1), the audit (§7.2–§7.4), aircraft management (§4.3) and the experience report (§8.3). Milestone 8 is done: the backup file, restore, and Drive sync (§3.3). Milestone 9 is done: manual entry with the five profiles, editing, the importer's flight-number conversion and parallel logging, the built-in fields and the small additions (§5; the step plan is in `docs/HANDOFF.md`). Merging two devices (§3.3) is done. Milestone 10, export to the apps, comes next.

| #     | Milestone                                                                                                    | What exists at the end                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| 0     | Scaffold                                                                                                     | Repo, tooling, CI, this document                                                                  |
| 1     | Core model + importers                                                                                       | Both exports parse into the common shape; command-line profile of each file; synthetic fixtures   |
| 2     | Matching + diff                                                                                              | Command-line audit report of the two real exports: pairs, orphans, classified differences, totals |
| 3     | Validation engine                                                                                            | Rule set runs over imported data from the command line                                            |
| 4     | App shell + local storage                                                                                    | Installable PWA; import files; browse entries; filter by rule, type, date                         |
| 5     | Audit UI                                                                                                     | Resolve differences, save decisions, re-import replays them. **First point of real usefulness.**  |
| 6     | Aircraft management                                                                                          | Type and aircraft lists with totals, registrations, configurations, bulk conversion entry         |
| 7     | Experience report                                                                                            | On screen, PDF, CSV                                                                               |
| 8     | Drive sync + backups                                                                                         | Data survives a lost iPad                                                                         |
| 9     | Manual entry with profiles                                                                                   | The app can become the master logbook                                                             |
| 10    | Export to ForeFlight / LogTen                                                                                | Old apps can be fed or retired                                                                    |
| later | Schedule import, voice entry, printable logbook, endorsements, currency, training progressions (§5, "Later") |                                                                                                   |

Milestones 1–3 need no UI and are well-specified, test-driven work, which suits delegation to cheaper models with review. Milestones 5 and 9 carry the design risk and need the most attention.

---

### 11.1 The first screens (milestone 4)

- **Books.** Each import is held as its own book (`logten`, `foreflight`; `main` stays hidden until it exists). The header's book switcher offers the books that exist and remembers the choice in the store's settings. Importing a file for an app that already has a book replaces it, after confirmation.
- **Logbook.** A virtualised ledger grouped by month, built to read like a paper logbook page: shared column grid, stronger vertical rules between column groups, and a pinned totals row at the foot. The total column adds flight time only; simulator and ground sessions show their session length (muted, dotted underline, "Sim" / "Ground" in the rule column) but are not flight time. Columns drop progressively as the ledger narrows.
- **Filters** live in the URL query string (`q`, `rule`, `kind`, `type`, `from`, `to`, `findings`, `order`), so they survive reload and Back/Forward. "Other" covers Part 135 and other rules.
- **Entry detail** is a side pane at 1000 px and wider and a full-screen sheet below; `#/entry/:id` deep-links to it. Findings are listed first because they are what an audit looks for.
- Validation runs once per book load, after first paint; the totals row says "checking findings…" until it finishes.

## 12. Open questions

Answered: logbook date, time entry, report layout, converted variants, custom field labels, hosting, Drive layout, hobbs/tach, the manual-entry questions of 2026-11-29 (§5), validation on the entry form (2026-12-06: the rules run before saving and an error blocks Save, as §6 says), and the step 9f questions (2026-12-06: choosing the profile, ground training, lesson type, new training devices, the custom fields, one slice per form; §5). Still open:

1. **Conversion dates** for the CRJ-700 → CRJ-550 tails in the logbook (and later CRJ-200 → CRJ-450). Wanted in milestone 9; the pilot supplies them on the Aircraft screen, or the entry form records one when a converted tail is first flown (§4.3).
2. **Crew schedule.** SkyWest's SkedPlus page exports in several formats (calendar, CSV and others). Low priority while every leg is typed; look at a sample when schedule import comes up.
3. **Digital signatures** (to research, not milestone 9). LogTen and ForeFlight hold instructors' and examiners' electronic signatures on some entries. Find out what the FAA requires of electronic logbook signatures (its guidance on electronic signatures and recordkeeping), whether either app can export a signature with enough to verify it, and how a signed entry would be locked against edits here. Until then the pilot's printed LogTen pages stand as the record of signed entries.

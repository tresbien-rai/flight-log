# Handoff

Where the project stands, how to pick it up, and what is known to be unfinished. Read this
first, then `docs/DESIGN.md` for the reasoning behind each decision. Update both as work lands.

Last updated: entry form review, first part: nothing typed is lost and wrong airline legs are not saved (DESIGN §5, "after milestone 9"). Next: a shorter airline form (below), then milestone 10, export to the apps.

## State

| Milestone                   | Status                               |
| --------------------------- | ------------------------------------ |
| 0 Scaffold                  | done                                 |
| 1 Core model + importers    | done                                 |
| 2 Matching + diff           | done                                 |
| 3 Validation engine         | done                                 |
| 4 App shell + local storage | done, deployed                       |
| 5 Audit UI                  | done                                 |
| 6 Aircraft management       | done                                 |
| 7 Experience report         | done                                 |
| 8 Drive sync + backups      | done (two-device merge done after 9) |
| 9 Manual entry              | done                                 |
| 10 Export to the apps       | not started (see DESIGN §11)         |

- **Branch:** `main` exists and is what Railway deploys. Work happens on a branch and reaches
  `main` by pull request, merged by the agent once CI passes (see CLAUDE.md). If a session's
  permission check blocks the merge, say so and leave it to the pilot. GitHub's default branch
  is still the first working branch (`claude/clever-gauss-07u08g`, checked 2026-12-06); the
  pilot should switch it to `main` in the repository settings.
- **Hosting:** <https://flight-log.up.railway.app> (until 2026-11-23 it was `web-production-30875dbb.up.railway.app`, which no longer exists; the browser keeps data per address, so anything stored under the old one is reachable only from a copy of the app still running there). Railway project "Flight Log", service `web`, built from `main` on every
  push. `npm run build` then `npm start` (a static file server over `dist/`). Nothing on
  Railway stores logbook data; it lives in the browser's IndexedDB.
- **Checks:** `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`,
  `npm run build`. GitHub Actions runs the same five on every push and pull request.

## Map of the code

| Path                  | What it is                                                                                                                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/model`      | Canonical types: `Entry`, `Airframe`, `AircraftType`, `Logbook`                                                                                                                                                                                                                          |
| `src/core/aircraft`   | Built-in type list and `matchType`; the pilot's aircraft edits (`applyAircraftEdits`); drawings per type (`silhouetteOf`); engine buckets                                                                                                                                                |
| `src/core/importers`  | `importLogTen`, `importForeFlight` → `SourceRecord`s; `toLogbook` → canonical entries; `presets.ts` holds this pilot's custom-column mappings                                                                                                                                            |
| `src/core/reconcile`  | `matchRecords` (pairing two imports), `diffPair` (field-by-field comparison), `resolve` (apply decisions), `toMergedLogbook`                                                                                                                                                             |
| `src/core/validation` | 36 rules, `validate`, per-source default rule switches                                                                                                                                                                                                                                   |
| `src/core/reports`    | `experienceReport` (layout in, tables out), built-in layouts, look-back dates, `reportToCsv`                                                                                                                                                                                             |
| `src/core/backup`     | The backup file: shape and version (`types.ts`), `toBackup`, `parseBackup`, `summarizeBackup`, migrations; `planSync` and `backupsToPrune` for Drive (`sync.ts`)                                                                                                                         |
| `src/core/query`      | `indexLogbook`, `filterEntries`, `sortEntries`, `totalEntries`, `groupEntries`, `aircraftUsage`                                                                                                                                                                                          |
| `src/core/airlines`   | `Airline`, `EmploymentPeriod`, the starter airline list, `employmentOn`; reading, converting and displaying flight numbers (`flightNumbers.ts`)                                                                                                                                          |
| `src/core/profiles`   | The five entry profiles as data (what each shows, pre-fills and works out) and `isShown`                                                                                                                                                                                                 |
| `src/core/entries`    | Drafts (`newDraft`, `nextLeg`, `returnTrip`, `draftFromEntry`), `finishDraft`, clock-time input (`resolveClock`), corrections to imported entries (`applyEntryEdits`)                                                                                                                    |
| `src/core/airports`   | Bundled airport table (generated, ~3 MB) and lookup                                                                                                                                                                                                                                      |
| `src/core/time`       | Durations in minutes; UTC clock ⇄ local date helpers; sun position (`isNight`, `isNightForLandings`)                                                                                                                                                                                     |
| `src/storage`         | Dexie database, `LogbookStore` (books, source files, decisions, aircraft edits, entry corrections, profile documents), `importFile`, `loadAudit`, `saveEntry` (`entries.ts`), `collectBackup` / `restoreBackup`, Drive calls (`drive.ts`) and sync glue (`driveSync.ts`), airport loader |
| `src/app`             | React screens: shell, import, ledger, entry detail, entry form, report, aircraft, audit, settings; `sync/DriveSyncProvider.tsx` runs Drive sync; `art/silhouettes.ts` holds the type drawings                                                                                            |
| `scripts`             | `profile`, `audit`, `validate`, `report`, `build:airports` command-line tools                                                                                                                                                                                                            |
| `fixtures`            | Synthetic exports that reproduce each file quirk; `fixtures/pair` is a matching LogTen + ForeFlight pair for the audit; `fixtures/backup` holds a sample backup per version                                                                                                              |
| `data/`               | Git-ignored. Real exports and generated reports go here and nowhere else                                                                                                                                                                                                                 |

Contracts live in each folder's `types.ts`. They were written first and the implementations
built against them; change a contract deliberately, not in passing.

## How the work has been done

The session lead writes the contracts (types, a precise behavioural spec, the design direction)
and reviews; well-specified pieces are delegated to cheaper models, each in its own git
worktree, then merged. Every delegated piece was required to pass the five checks and to be
run against the real exports with counts-only reporting. This has worked well and is worth
continuing. Things that needed correcting after delegation, as a guide to what to review:

- Assumptions about the data that the real files contradicted (the meaning of the date
  column; pilots listing themselves as PIC on solo flights).
- Rules that were technically per spec but noisy on real data.
- Config drift (tsconfig includes, test typing) when two agents each solved the same problem.

## Facts about the data that cost time to learn

- **Both exports date a flight by the UTC date of departure.** `toLogbook` defaults to
  `dateBasis: 'utc'` and derives the local date from the departure airport's time zone.
- **LogTen exports custom fields without labels.** `customTime1/2/3` are dual given to
  commercial / instrument / private students, `customTime10` is cross-country over 50 NM,
  identified by matching column totals against ForeFlight.
- **ForeFlight has no flight number field.** The pilot puts flight numbers in the comments.
  Nothing parses them out yet (see Known gaps).
- **ForeFlight rounds every time to a tenth of an hour; LogTen keeps hundredths.** About 600
  matched flights differ only by this.
- **The landing counts are not like-for-like** between the apps (LogTen's day/night counts
  include touch-and-goes; ForeFlight's are full-stop only plus an all-landings total).
  `diff.ts` compares derived quantities; `toLogbook` makes a best-effort split and notes when
  it had to assume.
- **PIC plus dual received, and PIC plus dual given, legitimately overlap.** Pilot-monitoring
  legs legitimately have no takeoffs or landings.
- **Simulator time is never part of total time.** Total flight time is aircraft time only.
  The ledger's totals row excludes simulator and ground sessions and counts them separately.
  Keep it that way in reports.
- **43 simulator sessions exist only in ForeFlight** (training-device time toward initial
  ratings). They are wanted in the merged logbook.

## Known gaps

App:

- The airline form is about three and a half landscape iPad screens long. Planned next, with the
  pilot: about one screen, in the order ACARS gives things, worked-out times on one line that
  opens, rarely used fields tucked away, and New entry offering to continue from the last leg.
  Then the same for the other forms. Also open from the review: landing counts start at a real
  0 (typing 3 gives 03), and Enter does nothing in the time fields.
- Not yet tested on a real iPad, nor offline. The service worker precaches everything
  (about 3.4 MB), but nobody has run it with no network.
- App icons are plain placeholder squares.
- No manual light/dark switch; it follows the device.
- Going to Import and back loses the current filters.
- In the phone-size entry sheet, Escape and the arrow keys do nothing.
- A My logbook built before step 9f4 keeps the DG-PPL / DG-IRA / DG-CPL values in `custom`, so
  its flights show no level ticks and the report's DG columns read zero until **Rebuild my
  logbook** (Audit) moves them into the ticks. Corrections are kept. The same goes for a book
  built before step 9h and its passenger counts and flags (in `custom` until rebuilt, so the
  Marks filter finds none of them).
- Event marks are for finding entries only; nothing works out currency from them yet.
- A new GA flight's landings start at zero: nothing works them out, as the PF tick does on the
  airline form.
- No "Undo my corrections" for an imported entry: putting every field back by hand removes the
  correction, but nothing does it in one step.
- Books imported before milestone 5 have no stored source file. The audit needs both files
  imported again once (`loadAudit` reports which are missing).
- Column mappings for custom fields are hard-coded in `src/core/importers/presets.ts`
  for this one pilot. They need to become a setting before anyone else can use the app.
- The airport table is one 3 MB chunk (1 MB compressed). Dropping names or the smallest
  airports would shrink it considerably.
- Lint reports one warning: the list-virtualisation library is incompatible with the React
  compiler.

Core:

- Fingerprint stability between two exports taken at different times has not been tested:
  only one pair of exports (2026-11-17) has been seen. The pilot expects LogTen not to write
  anything that changes per export. Check it when the next exports arrive: the audit screen
  lists decisions that no longer match anything.
- In the two imported books the operating rule still defaults to Part 91 where the source
  does not state it. In the merged logbook it is proposed and confirmed on the audit screen.
- Night time on imported entries is taken from the source as typed; there is no independent
  check on it beyond "not more than total". Typed entries have it worked out from times and
  position (`finishDraft`, 9a), but nothing yet compares an imported entry against that.
- `totalSource` is always `typed` after import, even when clock times agree with the total. An
  edit keeps it (and the total) while the times are untouched.
- The built-in type list (`src/core/aircraft/catalog.ts`) holds only the types this pilot has
  flown, the CRJ-450/550 conversions and two simulator types. Any other type keeps the
  source's code; the pilot can complete it on the Types screen. Simulators that ForeFlight
  records as representing `C172` (no model) point at an unlisted `C172` type for the same
  reason; editing the simulator fixes it.
- Seven type drawings exist (`src/app/art/silhouettes.ts`); the pilot intends to add more
  and to set up a workflow for drawing them. The file's header says how to add one.
- People are keyed by the words of their name in any order. Different spellings of one
  person (7 people in the real exports) are still separate people and show as crew differences.
- No export to the apps (DESIGN §9, milestone 10). The backup file is the JSON export.
- Flight numbers are not parsed out of ForeFlight comments; they show up as longer remarks.
  Imported marketing numbers are converted only in My logbook, on "Build my logbook" (9g); the
  imported books keep them as exported.
- A typed flight whose date, aircraft, airports or out time differ too much from its exported
  copy is not recognised, and counts twice until one is deleted (the duplicate-entry rule may
  flag it when the out times agree).
- Custom field definitions (`CUSTOM_FIELDS`, beside the column mappings in
  `src/core/importers/presets.ts`) are this pilot's, hard-coded like the mappings.
- `npm audit` reports vulnerabilities in dev dependencies; not triaged.

## Milestones 5 and 6: what was built

**Milestone 5, the audit** (DESIGN §7; §7.2–§7.4 describe what is built):

- Decisions stored by fingerprints of the raw rows and replayed on re-import
  (`src/core/reconcile/types.ts`, `resolve.ts`); merged logbook (`merge.ts`); glue in
  `src/storage/audit.ts`.
- Audit screen (`src/app/routes/AuditRoute.tsx`, `components/AuditOverview.tsx`,
  `components/AuditDetail.tsx`, `lib/audit.ts`): open counts, totals per app and merged,
  rules for whole groups, per-field choice, pairing confirmation and pairing by hand,
  one-app-only entries, stale decisions, "Fix in the apps", "Build my logbook".
- Settled without asking (pilot's choice): rounding keeps the more precise value; a flight
  number only one app has is taken.
- Takeoffs and landings decided together, with a suggested side (`suggest.ts`, sun position
  in `src/core/time/sun.ts`). Operating-rule proposals (`rules.ts`). Crew compared person by
  person; given and family names stored separately; Settings for name order and flight-number
  style. Flight numbers stored as `DL3939`.

**Milestone 6, aircraft management** (DESIGN §4.3):

- Built-in type list mapping both apps' spellings onto one set of types
  (`src/core/aircraft/catalog.ts`, `match.ts`).
- Aircraft screen (`src/app/routes/AircraftRoute.tsx`, forms in
  `components/AircraftForms.tsx`): types, aircraft and simulators with totals, drawings,
  links between them and to the logbook (`?type=`, `?aircraft=`).
- Editing types, aircraft (type history and conversions, registrations, serial number, TAA,
  notes), simulators (name, level, represented type, notes, merging two into one), fleet
  conversions from a pasted list, and adding an aircraft by hand. Edits live in the
  `profile` table apart from the books and are applied when a book is read (`useBook`), so
  re-imports keep them.
- Side-view drawings for seven general shapes plus simulators, drawn for this app
  (`src/app/art/silhouettes.ts`); each listed type names its shape, others fall back by class
  and engine.

What the real exports (2026-11-17: 1,771 LogTen rows, 1,813 ForeFlight rows) show:

- 1,770 pairs, 21 below an exact match; 44 one-app-only entries (43 simulator sessions in
  ForeFlight, 1 ground session in LogTen).
- With rounding and flight numbers settled automatically, 1,983 fields are open before any
  rule. The blank-in-one-app rule leaves about 360, mostly crew, route, landings and remarks.
- 1,142 flights have no operating rule in either app: 116 CRJ legs from 2 Dec 2022 to
  15 Jul 2023 (proposed Part 121) and 1,026 piston flights (proposed Part 91).
- Both apps produce the same 16 types. CRJ-700: about 1,310 h in 659 flights.

## Milestone 7: what was built

DESIGN §8.3 is the full description. In short:

- `experienceReport` in `src/core/reports` (contract in `types.ts`): recent experience
  (look-backs from an "as of" date), characteristics, category and class, engine, operating
  rule, by type (variant sub-lines, optional family line, or grouped by ICAO designator or
  type rating), simulators by level and by represented type; custom fields as columns.
  Rounding once or per flight. Every cell carries the entry ids behind it.
- Report screen (`src/app/routes/ReportRoute.tsx`, `components/ReportSheet.tsx`,
  `components/ReportLayoutPanel.tsx`, `styles/report.css`): three built-in layouts, saved
  layouts (profile table, `reportLayouts`), a layout panel for every switch, print or PDF on
  one landscape page, CSV. Tapping a number opens the logbook with a "Report: …" filter
  (`?report=1`; the list itself is in memory in the shell).
- Pilot details for the report header in Settings (profile table, `pilot`;
  `src/core/model/pilot.ts`).
- `npm run report` prints the report for an export.
- Checked against ForeFlight's own report of 2 June 2024 with the "Like ForeFlight" layout:
  every figure of the type, class, engine and simulator tables matches. Complex and
  retractable differ because the type list corrected ForeFlight's aircraft attributes.

Left for later: a user-defined filter for the report (the pilot mentioned LogTen's; not
needed yet), certificates as structured data rather than text.

## Milestone 8: what is built, and what is next

Goal: data survives a lost iPad (DESIGN §3.1, §3.3). Agreed with the pilot: build the backup
file, restore, and Drive sync now; leave two-device merge until after milestone 9.

**Built (DESIGN §3.3, "as built"):**

- `src/core/backup`: the file shape (version 1 at milestone 8, version 2 since 9b), `toBackup`,
  `serializeBackup`, `parseBackup` (refuses with a reason; migrates older versions),
  `summarizeBackup`. A synthetic sample of each version is in `fixtures/backup/` and is read by
  the tests.
- `src/storage/backup.ts`: `collectBackup` reads the store; `restoreBackup` rebuilds the two
  imported books from the backup's export files (`convertSource`, shared with `importFile`)
  and writes everything in one transaction through the new `LogbookStore.replaceAll`.
- Settings → Backup (`src/app/components/BackupSettings.tsx`): download, share, restore with a
  confirmation that names what is deleted, last-backup time, persistent-storage request.
- The backup is the small one: export files, decisions, aircraft edits, profile documents,
  `main`, and the name-order and flight-number-style settings. Restore replaces; it never
  merges.

Measured: converting and saving both imported books at the real exports' row counts takes
about a quarter of a second in Node (an iPad will be slower, but it is the same work as one
import of each file). Not yet tried: a backup of the real data, and download or share from
the iPad home-screen app.

**What is on the device** (Dexie database `flight-log`, schema version 3, `src/storage/db.ts`):

| Table                                                        | What                                                                                                                                                                                                  | In the backup?                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `entries`, `airframes`, `aircraftTypes`, `devices`, `people` | three books (`logten`, `foreflight`, `main`), rows keyed by book                                                                                                                                      | `main` only; the other two are rebuilt                      |
| `books`                                                      | info per book (file name, import time, notes)                                                                                                                                                         | for `main`; rebuilt for the others                          |
| `sources`                                                    | the two export files as text (about 1.6 MB together)                                                                                                                                                  | yes                                                         |
| `decisions`                                                  | every audit decision                                                                                                                                                                                  | yes                                                         |
| `profile`                                                    | aircraft edits (`aircraftEdits`), entry corrections (`entryEdits`), and the documents `doc:reportLayouts`, `doc:pilot`, `doc:employment`, `doc:airlines`, `doc:profileSettings` (entry-form switches) | yes                                                         |
| `settings`                                                   | display choices, selected book, working report layout, last-backup time, Drive sync state, the unsaved new entry (`entry.draft`) and unsaved edits (`entry.editDraft`)                                | name order, flight-number style and partner-code style only |

A new table or profile document must be added to the backup (`BackupContents`, `collectBackup`,
`restoreBackup`, `replaceAll`) with a new version and migration, or it will not survive a restore.

**Drive sync (built; DESIGN §3.3 "as built", second part).** Settings → Google Drive. Sign-in
was proved on the pilot's iPad on 2026-11-29 in a browser tab: Google's window ("Sign in with
Google") signed in and a test write worked. Not yet tried from the home-screen icon. While signed in the app uploads the backup file
as `Flight Log/logbook.json` after changes, every ten minutes and on return to the app, keeping
dated copies in `Flight Log/backups/`, and never overwrites a `logbook.json`
it has not seen; when another device has written, it merges the two and uploads the merge. Code: `src/core/backup/sync.ts` (pure plan), `src/storage/drive.ts` (Drive
calls, in-memory fake), `src/storage/driveSync.ts`, `src/app/sync/DriveSyncProvider.tsx`,
`src/app/components/DriveSettings.tsx`, `src/app/lib/googleSignIn.ts` and `googleRedirect.ts`.

Google Cloud setup (the pilot's own project, client ID in `VITE_GOOGLE_CLIENT_ID` on Railway,
public): authorised JavaScript origins `https://flight-log.up.railway.app` and
`http://localhost:5173` (no path, no trailing slash; Google's form refuses them otherwise).
These are all the window sign-in needs. The fallback redirect sign-in would also need
**Authorised redirect URIs** (a separate list on the same client, where a path and trailing
slash are allowed): `https://flight-log.up.railway.app/` and `http://localhost:5173/`. None is
registered (checked 2026-11-29). The project is unpublished: only listed test users can sign in
and grants lapse after 7 days. Publishing needs Google's Branding page completed; the pilot is
doing that. To check an origin or redirect URI without a browser at that address, open Google's
`/o/oauth2/v2/auth` URL with the `origin` (window) or `redirect_uri` (redirect) changed and read
the page.

Known gaps:

- Not tried on the iPad: the merge and restore-from-Drive paths, and sync from the
  home-screen app over several days (the token lasts an hour, so the pilot signs in again each
  session).
- Two devices: merged three ways against the last synced copy (`drive.base`). The first merge
  after upgrading has no base, so it keeps everything from both sides and a deletion made on one
  device comes back. Profile documents, settings and aircraft edits carry no timestamp: when both
  devices changed the same one, this device's is kept. Each merge upload keeps a dated copy in
  `backups/`.
- The `drive.trialLog` setting from the sign-in trial is left on the device, unused.

## Milestone 9: manual entry, the plan

Goal: the app can become the master logbook (DESIGN §5, decisions of 2026-11-29). Each slice
is one pull request, merged when CI passes; contracts first, as before.

**9a. Contracts in core** (no UI) — **done**; DESIGN §5 "as built" lists what exists.

- `Airline` (ICAO, IATA, name, regional partners) and the pilot's `Employment` periods
  (airline, from, to, seat, default rule); a starter list of airlines as data, editable.
- Flight numbers: operating number plus `marketingCarrier` on `Entry`; parsing what is typed
  (`5123` with a chosen partner, `DL5123`, `SKW5123`); converting a marketing number by the
  employment on a date; both display forms.
- Profiles as data: which fields each of the four shows, pre-fills, derives and hides, and
  which optional fields (flight attendants, hobbs and tach, custom fields) are switched on.
- Go-around and missed-approach events with a reason; `goArounds` derived from them.
- Derivations: total from block times; night time from times and positions (sun along the
  great-circle track); PF → one day or night takeoff and landing (`isNightForLandings`);
  local date and +1 markers.
- `nextLeg(previous)` and `returnTrip(previous)` drafts; validation of a draft before saving.
- Entry edits: a correction to an imported entry kept apart from it (like aircraft edits);
  manual entries are `source.kind: 'manual'`; deletion is a tombstone.

**9b. Storage and backup** — **done**; DESIGN §5 "step 9b" lists what exists. For 9d: save
with `saveEntry(store, entry, at, newPeople)`; a new tail should go through aircraft edits
(`added`) so it survives a rebuild; new crew members are passed as `newPeople`.

**9c. Settings** — **done**; DESIGN §5 "step 9c". The pilot should check the starter airline
list and partners there. For 9d: `useEmployment`, `useAirlines` (`src/app/hooks/useAirlines.ts`)
and `useProfileDoc('profileSettings', completeProfileSettings)` give the form its defaults;
`FlightNumberText` shows a flight number.

**9d. The airline entry form** — **done**; DESIGN §5 "step 9d". Not yet: scheduled times and
custom fields on the form (their switches exist), the other three profiles (9f).

The form runs the validation rules before saving (`validateEntry`; decided with the pilot
2026-12-06): a rule error keeps Save off, warnings and notes are listed and do not.

**9e. Edit and delete** — **done**; DESIGN §5 "step 9e". Decided with the pilot (2026-12-06): an
entry that breaks an error rule cannot be saved after any edit, even an unrelated one, until the
error is fixed; there is no override (DESIGN §6). For each 9f form, in `src/app/lib/entryForm.ts`:
add the profile to `FORM_PROFILES` (and `PROFILE_NAMES` in the route), list the entry fields the
form fills in `formKeys` (the rest is carried in `base`), add its inputs to `KEPT`, its typed
durations to `typedDurationsFor`, and check its entries in `entryForm.roundtrip.test.ts`, which
runs every fixture flight through its own form (GA or instruction) and, forced to Part 121,
every flight but instruction through the airline form.

**9f. The other profiles** — **done**. Decided with the pilot on 2026-12-06 (DESIGN §5, "Decided
with the pilot for step 9f"): five profiles, ground training being the fifth; a profile switch at
the top of the form, starting from the employer on the date (Next leg and Return trip keep the
previous profile; an edit switches only between the flight profiles); no lesson type; a new
training device is added from the form like a new tail. One pull request per form, each for new
entries and for editing:

- **9f1. Simulator** — **done**; DESIGN §5 "step 9f1". The profile switch, device (new ones
  added through `aircraftEdits.addedDevices`), session length, simulated instrument, dual
  received, approaches, holds, instructor; sessions in the round-trip test.
- **9f2. Ground training** — **done**; DESIGN §5 "step 9f2". A fifth profile, `ground`; date,
  length, instructor, remarks; sessions in the round-trip test.
- **9f3. GA** — **done**; DESIGN §5 "step 9f3". Starting profile from the job; typed total, or
  from hobbs or block times; hobbs and tach with the previous readings offered; passengers when
  switched on; Airline leg / GA switch while editing; fixture flights through the GA form in the
  round-trip test.
- **9f4. Instruction given** — **done**; DESIGN §5 "step 9f4". Student; PIC and dual given follow
  the total; the level-of-instruction ticks (`Entry.instructionLevels`), which replace the `DG-`
  custom durations on import and as built-in report columns; Airline leg / GA / Instruction
  switch while editing. Every entry can now be edited.

**9g. Importer** — **done**; DESIGN §5 "step 9g". On "Build my logbook": marketing flight
numbers converted by employment (airline flights only); a flight typed here that also arrives
in an export is linked to it (`linkedImportId`), counted once as typed, the exported copy left
out; the build's notes show under My logbook on the Audit screen.

**9h. Built-in fields** — **done**; DESIGN §5 "step 9h". Passenger count (airline form by
default, switchable on GA), the flag, and event marks (flight review, IPC, checkride, 61.58) as
entry fields; a Marks filter on the logbook and a match in search; report columns Pax and Flag;
the importers' values move out of `custom` as the logbook is built, ForeFlight's own event
columns included.

**Small additions** — **done**; DESIGN §5 "the small additions". The Drive sync state in the
header (`SyncStatus`), linking to Settings; after an import, and under My logbook on the Audit
screen, the number of entries with errors and **Show them** (`ErrorCount`), which opens the
logbook with the new **With errors** filter.

**After milestone 9:** merging two devices — **done**; DESIGN §3.3 "Merging with another
device", `src/core/backup/merge.ts`, `mergeWithDrive` in `src/storage/driveSync.ts`.

**Next:** milestone 10, export to the apps.

**Not in milestone 9:** digital signatures (DESIGN §12.3), SkedPlus schedule import (§12.2),
phones and merging two devices. Recorded for when other pilots use the app (DESIGN §5, "Later"):
training progressions in a larger Career section, currency tracking, fully custom fields, and a
choice of profile on New entry.

Open questions for the pilot are listed in DESIGN §12.

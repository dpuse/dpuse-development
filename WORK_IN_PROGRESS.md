# Data view storage plan

How the data view workflow stores and queries data after the audit, and where workspace data (data view configs,
event query configs and later kinds) lives. Paste the **Shared context** section plus one open item or phase into a new
chat. Each item ends with its own checks.

## Shared context (paste with every phase)

Repos are under `/Users/jonathanterrell/DPUse/GitHub`. Follow the `CLAUDE.md` files there and in each repo. Commit to
`main`. A change to `dpuse-shared` is released (`npm run release`) before the repos that use it bump to the new version.
`dpuse-development` bundles `dpuse-shared` into its own build, so a change to the connector config schema (for example a
new action name) also needs `dpuse-development` bumped and released before a connector using it can release.

Decisions already made:

1. A preview is enough to work with a data view. The audit, investigate and transform are optional.
2. The audit stores no records. It only reads, and its result, the columns it detected included, replaces the data
   view's `contentAuditConfig` whole. The user's choices are kept apart in `columnChoiceConfigs`, because the audit only
   advises. Opening an item previews and audits its first 64 KB. The Audit menu always lists 64 KB, 1 MB, 10 MB, 100 MB
   and All, with sizes at or past the item's size dimmed, so a changed item can be audited again in part. Every audit
   reads from the start, and Stop keeps what was read, ending at a record boundary (`endAtRecordBoundary` in
   `objectParsing.ts`). `contentAuditConfig.isComplete` says the audit reached the end of the item. A data view holds
   `readingConfig` (how the item is read), `sampleConfig` (up to the first 64 KB as text, with records saved only for
   an item that has no text, such as a table), `contentAuditConfig` (what was audited) and `columnChoiceConfigs`.
3. A data view's records are loaded into a store, re-read from the source using each column's type: the type the user
   chose, otherwise the type detected by the audit or the preview. They stay saved on OPFS across sessions, and are
   loaded again only when the columns or a chosen type change or the user chooses 'Load again'. If the item's header
   record differs from the preview's, nothing is loaded and any earlier load is kept. The engine reads from the source
   connector and writes to the store connector, so the records never pass through the app.
4. There are three store connectors, and the user chooses one per data view in the Store select on File, with Auto as
   the default. SQLite is used when none is chosen. See H for the evaluation.
    - `dpuse-connector-dexie-js`: smallest download (43 KB gzipped) and works in every tab at once, but groups and sorts
      in memory, so it suits smaller data.
    - `dpuse-connector-sqlite-wasm`: light. The `.wasm` is 0.4 MB gzipped, and starting it takes about 15–30 MB of
      memory. Grouping takes 0.4–2.5 s at 1–3M rows.
    - `dpuse-connector-duckdb-wasm`: fast. The `.wasm` is 8.4 MB gzipped, and starting it takes about 180–390 MB of
      memory. Grouping takes under 0.1 s at 3M rows.
5. The SQLite and DuckDB connectors are built from `connectors/dpuse-connector-template` and published to R2 like every other connector. Each
   serves its own `.wasm` (and DuckDB's worker script) from its R2 folder. They can't come from `my.dpuse.app`, because
   Workers Static Assets limits each file to 25 MiB and DuckDB's `.wasm` is 33.7 MB. `uploadModuleToR2` uploads `.wasm`
   as `application/wasm`, which Cloudflare compresses (checked: Brotli).
6. All three connectors implement the same store actions in `dpuse-shared`: `openStore`, `closeStore`, `loadObjectRecords`,
   `queryRecords` and `dropObject`. Queries are structured (filters, sorts, grouping with count, countDistinct, sum,
   average, minimum and maximum, offset and limit). Columns are named by their position in the audit's columns, because
   an audited column has a label but no id. Results come back in one engine-neutral shape (`StoreRecord[]`).
7. Data is saved on OPFS from the start, one database per connector. A saved data view starts in a table named by its
   id, and a load for unsaved changes has a table of its own.
8. Only one tab can use a store. This is an OPFS limit, not an engine one: tested in Chromium, Firefox and WebKit for
   both engines. Each connector takes a Web Lock before opening and releases it on close. A second tab gets
   'heldElsewhere' and the app shows "Investigate is open in another tab", with 'Use it here' to take the store over
   (`storeTakeover`, over a broadcast channel). Two tabs still can't use a store at once.
9. DuckDB-Wasm is pinned to `1.33.1-dev110.0` (npm `latest` 1.33.1-dev57.0 doesn't write to OPFS and lacks the
   `duckdb-base.wasm` the build needs), with `apache-arrow` 17.0.0, the major version DuckDB depends on (`^17.0.0`). The
   connector's `.ncurc.json` rejects both, so 'npm run check' can't offer `latest`, and 'Check configuration files'
   reporting that file as different is expected. Raise either pin by hand, and test the round trips when doing so.
   SQLite Wasm is pinned to `3.54.1-build1` on the `opfs-sahpool` VFS, which needs no COOP/COEP.
10. A value that doesn't fit its column's type is stored as null, and counted per column
    (`invalidValueCounts` in the load result) so the user can see it, because the type may be a guess from a sample or a
    choice the user got wrong.
11. Remote stores (MotherDuck, Turso, D1, Postgres) come later as their own connectors implementing the same store
    actions. MotherDuck no longer needs cross-origin isolation (removed in wasm-client 1.5.2), but needs CSP entries for
    `app.motherduck.com`.
12. Rust (`dpuse-tool-rust-csv-core-parser`) only parses. It has no storage or network code.
13. The meta store is renamed the workspace store, on TinyBase: a `MergeableStore` saved to IndexedDB, synced for
    signed-in users to a TinyBase `WsServerDurableObject` in `dpuse-api`, saved with
    `createDurableObjectSqlStoragePersister(…, this.ctx.storage.sql, { mode: 'fragmented' })`.
14. The app calls `navigator.storage.persist()` when the user first saves work, not when the page opens.
15. Deferred: sharing datasets as Parquet snapshots on R2 through signed links from `dpuse-api`.
16. Dexie stays available as a store connector (`dpuse-connector-dexie-js`). Only the workspace store stopped using it.
17. Transform steps are part of the data view's draft, so Save and Discard cover them and a user can try a transform and
    throw it away without changing the saved data view.
18. A data view config changes only when the user clicks Save. Until then the changes are held in page memory, never in
    the workspace store or browser storage, so nothing unsaved can sync. A reload or crash loses them. The rule is in
    `dpuse-app/CLAUDE.md` under Saving.
19. The workflow has three steps: Connection, File and Explore. The audit is not a step: the Audit menu sits in the
    preview toolbar on File, beside one message that reads the same at every stage. One pill holds Discard, Save and the step's action, and Explore goes to Explore and loads in
    one click. Leaving a data view with changes asks 'Discard changes?' with Stay and Discard.

How it works, as of 2026-12-01:

- `dpuse-engine/src/engine.ts` `loadObjectRecords` reads the source with `retrieveRecords`. `constructStoreRecordChunks`
  (`src/storeRecords.ts`) skips the header record and types each value. The store pulls each chunk in turn, so the
  source reads no further than the store has written.
- `dpuse-app/src/features/studio/dataViews/_state/dataViewStore.ts` holds `INVESTIGATE_STORE_CONNECTOR_ID` (SQLite), used
  when a data view has no store chosen. `dpuse-app/src/state/dataViewLoads.ts` keeps four things in local storage: the
  columns each data view was loaded with (`dpuse-investigate-loads`), the table each load went into
  (`dpuse-investigate-tables`), the tables no longer needed (`dpuse-investigate-unwanted-tables`) and each load's
  per-column counts of values that did not fit (`dpuse-investigate-invalid-counts`). Save makes the draft's table the
  saved one. Discard and delete add tables to the unwanted list, and they are dropped the next time the store opens, so
  nothing downloads a store's engine just to drop a table. Opening the store also drops the table of a draft lost to a
  reload or crash.
- `InvestigateDataPanel.vue` opens the store, loads when asked with progress and Stop, shows the 'heldElsewhere' and
  'unavailable' messages, pages through records in `Table`, and closes the store on leaving. It lists the columns with
  values that did not fit, each linking to that column's detail, on every visit, because the counts are saved with the
  load.
- `dpuse-app/src/features/studio/dataViews/_state/dataViewDraft.ts` holds the open data view with the user's changes, in
  page memory. `useCurrentDataView` (`_state/dataViews.ts`) gives the steps the draft when there is one, otherwise the
  saved data view. A new data view
  exists only as a draft, with 'new' in the URL until Save. Any change sets the indicator, and Save or Discard clears it.
- `_state/dataViewColumns.ts` joins the columns from the preview or the audit with the types the user chose.
  `selectItem/useItemAudit.ts` runs the audit, and `_columns/ColumnDetail.vue` is the detail beside the Columns table,
  on File and Explore.
- DuckDB connector workarounds, all in its `src/index.ts` and `src/duckdbSql.ts`:
    - DuckDB's worker starts from a blob that creates its own Trusted Types policy (`dpuse-connector-duckdb-wasm`, listed
      in the app's CSP) and `importScripts` the worker script from R2. A module worker fails under the app's CSP.
    - Arrow columns are built from typed arrays with `makeData`, because Arrow's builders use `new Function`, which the
      CSP forbids. Dates are staged as milliseconds and cast in SQL.
    - DuckDB leaves `duckdb/scratch/<id>/` (about 66 files) in OPFS. Each open removes the previous one, so at most one
      remains.
- Both CSV parser tools implement `parseStream` and `parsePreview`: `dpuse-tool-rust-csv-core-parser` (the default, set
  by `DEFAULT_PARSER_TOOL_IDS` in dpuse-shared) and `dpuse-tool-adaltas-csv-parser` (`csv-parse`). The user picks one in
  the item preview, and the audit and the load use the same one. An item previewed before Rust became the default keeps
  the parser saved with its preview. Both read the stream in 1 MB slices (see item A under Done). The Rust tool finds
  malformed quotes itself, because `csv-core` never reports a parse error. Both leave out a record they cannot read and
  report it as an issue, in a preview and in a full read.

Released, as of 2026-12-01: dpuse-shared 1.0.260, dpuse-development 1.1.105 (1.1.106 committed but not on npm),
dpuse-engine 1.0.302, dpuse-app 1.0.342, Adaltas CSV parser 1.0.137, Rust CSV parser 1.0.127, JSON parser
(`dpuse-tool-streamparser-json-parser`, alpha) 1.0.9, SQLite connector 1.0.134, DuckDB connector 1.0.155, file store
emulator connector 1.0.388, application emulator connector 1.0.179, dexie connector 1.0.135, dbnomics connector 1.0.126.
The engine, the app and the connectors are private, so their versions come from their release commits, not npm.

## Done

- **Phase 1 ─ The audit stops storing records.**
- **Phase 2 ─ Workspace store on TinyBase, local only.**
- **Phase 3 ─ Store connectors.** Store actions in dpuse-shared. SQLite and DuckDB connectors on OPFS, with the Web Lock
  and tested cross-origin under the app's CSP in Chromium, Firefox and WebKit. Measured on OPFS at 1M rows: SQLite loads
  in 1.9–3.0 s and groups in 0.9–1.4 s, DuckDB loads in 0.9–1.5 s and groups in about 15 ms.
- **Phase 4 ─ Load on demand and investigate.** The engine's load operation, and the investigate panel with paging. The
  user has tested it in the released app, and it works.
- **A ─ Large audits crashed on iOS.** Fixed and tested by the user: a 168 MB, 375,000-record CSV audits in 59 s on an
  iPhone 13 and 35 s in desktop Chrome on an M4.
    - Cause: WebKit hands over a file stream in pieces of about 18 MB, against about 2 MB in Chromium. Parsing a piece
      that large at once took the tab past 5 GB. Reading the stream alone stays at 0.15 GB.
    - Fix: both parsers read each piece in 1 MB slices (`MAX_SLICE_BYTE_COUNT`). The Adaltas parser also waits for
      'drain'.
    - Peak memory in WebKit on a Mac (Playwright), before and after: csv-parse reading only 5.7–7.4 GB → 0.58 GB;
      csv-parse audit 5.6–7.5 GB → 0.93 GB; Rust reading only 1.3 GB → 0.51 GB; Rust audit 3.9–7.3 GB → 1.95 GB
      (0.86 GB on the iPhone 13 itself, see A2). WebKit runs vary by up to 3 GB from one run to the next, so repeat a
      run before trusting it. Chromium stays under 0.6 GB throughout. On iPhone, Safari's page process has a soft limit
      of about 1.5 GB.
    - Tested and ruled out: the per-value objects (`cast` in csv-parse made no difference) and GC lag (yielding between
      chunks made no difference).
    - To reproduce: generate the CSV with Python (14 columns, a long quoted notes column), bundle a worker that runs the
      tool's `parseStream` with the engine's `constructColumnAuditor`, and sample the `ps` RSS of Playwright's WebKit
      `WebContent` process every 250 ms.
- **B ─ Store queue limit.** Replaced in dpuse-engine 1.0.272 by `constructStoreRecordChunks`, which the store pulls
  from, so the source never reads ahead of the store.
- **C ─ Deleting a data view leaves its stored table.** Delete now adds the data view's tables to the unwanted list, and
  they are dropped the next time the store opens.
- **G2 ─ File changed below its header.** `_components/itemChange.ts` compares the item's `lastModifiedAt`, and
  `ItemChangedNotice` warns on File and Explore. It warns rather than blocking the load. (dpuse-app 1.0.294.)
- **G3 ─ Counts of values that did not fit.** Saved with each load and shown on every visit (see How it works).
- **E ─ Store connectors in the connection list.** They stay listed, and a store can now be opened as a source
  (`isStoreConnection` in `src/services/storeUse.ts`, dpuse-app 1.0.288).
- **Audit speed in JavaScript (A2 item 8).** About 20 engine commits made per-value work leaner, added fast paths for
  common number shapes and counted values that read one way once. The WDI audit (397,000 records) fell from 14.3 s to
  about 6.4 s under Vitest. Estimated distinct counts and coded-column detection followed, and the column detail shows
  'about N' and the coded fact. (dpuse-engine 1.0.286 to 1.0.302, dpuse-app d6e97d69.)

## Open items

### A2 ─ Audit performance

- Date and time inference took about 85% of the audit's time: every value of 8 characters or more was split again for
  each format. `temporalInference.ts` now splits each value once and skips values with no digit. Same results on
  308,700 distinct values. The audit fell from about 62 s to 14 s in WebKit and from 34 s to 13 s in Chromium, at the
  same peak memory (0.89–0.99 GB in four of five WebKit runs, 1.97 GB in one). (Done, released in dpuse-engine
  1.0.225.)
- Audit times measured by the user on the 168 MB, 375,000-record CSV, from the file store emulator connector:

    | Device             | csv-parse, before the date and time change | csv-parse, after | Rust, after  |
    | ------------------ | ------------------------------------------ | ---------------- | ------------ |
    | Desktop Chrome, M4 | 35 s                                       | 22 s             | 15.7 s       |
    | iPhone 13          | 59 s                                       | 37 s             | 26.1 s       |
    | iPhone 15          | 59 s                                       | not measured     | not measured |

- The same audit with the released inference rework, measured by the user with the default parser (Rust): desktop
  Chrome 11.2 s with 0.1 s waiting for data, iPhone 13 17.5 s with 0.8 s waiting for data.
- The investigate load of the same file, measured by the user with the app's load time: SQLite 17.7 s and DuckDB 13.6 s
  in desktop Chrome, SQLite 28.3 s and DuckDB 21.2 s in iPhone Safari.
- The audit summary now shows 'Waiting for data': the part of the duration the parser sat idle waiting for the next
  piece of the file (`sourceWaitDuration`, from `auditObjectContentWithParser`). Measured 0.1 s on desktop with either
  parser, 0 s on the iPhone 13 with csv-parse and 0.8 s with Rust. The download is always ahead of the parser, so
  the time is processing, not network. The wait for the server's first response falls before the audit's clock starts
  and is not counted.
- Peak memory on the iPhone 13 during the audit, recorded with Safari's Web Inspector (Timelines, Memory track):
  csv-parse 1.04 GB, Rust 0.86 GB. Both are under Safari's soft limit of about 1.5 GB. Memory returns to under 0.4 GB
  once the audit ends. Recording slows the phone, so the audit took about 55 s (csv-parse) and 45 s (Rust) while
  recorded.
- The WebKit benchmark on a Mac is a fair guide for csv-parse (0.93 GB) but not for Rust, where it gave 1.95 GB. Check
  memory on the phone before acting on a benchmark figure.
- Parsing alone, without the audit, takes about 0.7 s with Rust and 5.7 s with csv-parse in WebKit. Most of the
  audit's time is type inference in JavaScript, not parsing.
- The quoted flag (`valueWasQuoted`) cost nothing measurable: removing csv-parse's `cast` changed neither memory nor
  time. Building one `{ value, valueWasQuoted }` object per value costs about 0.4 GB of the Rust parser's 1.3 GB peak
  (before slicing) and little time.

Inference rework (all released, in the versions listed above):

- `classifyValue` (`src/dataTypes/inference/classification.ts`) says what a value is, for counting. The preview and the
  audit count through `src/dataTypes/columnTally.ts`. `convertValue` (`src/dataTypes/conversion.ts`) reads a value as
  its column's audited type for the load, with no guessing. `tests/fixtures/inferenceCases.json` holds 313 values and
  their expected results as plain data, for the Rust port to pass too.
- Column rules: blanks are left out of the 70%. The 70% applies to the main type (numeric, temporal), and the column
  takes the widest subtype present. A column under 70% is text, so nothing is lost. A column of only void values stays
  'unknown'. `invalidValueCount` counts the values that do not fit, which load as null.
- Columns record `formats` (a count per format, for dates, numbers and booleans), `dateOrderId`, `decimalSeparatorId`
  and `formatIssueIds`. A column's unambiguous values settle how its ambiguous ones (`03/04/2024`, `1,234`) are read.
  With no proof the browser's locale decides, and the column's Formats tab says why the column is unclear.
- Audits saved before this have no `formats` and may have 'unknown' columns, so audit them again before loading.
- `inferenceRecords` is no longer saved with a preview. The preview table shows `parsedRecords`.
- A blank value in a text column now loads as null rather than an empty string.
- A date, date-time or time with no time zone is taken as UTC, so the same text stores the same value in every browser,
  and investigate shows every date in UTC. A value with a time zone is therefore shown converted to UTC.
  `LOAD_FORMAT_VERSION` in `_dataViewStore.ts` is raised when stored values change meaning, so existing loads run again.
- Stored forms, chosen by measuring 375,000 values. SQLite has no date type, and its docs leave the choice to the
  application: a date is a whole number of days since 1970 (3.60 MB against 6.46 MB as text), a date and time is
  milliseconds since 1970 (5.02 MB against 9.72 MB), and a time is milliseconds since midnight (4.28 MB against 7.20 MB
  with milliseconds). `isDayNumber` on a stored column marks day numbers, so a date column loaded earlier still reads
  correctly. DuckDB uses `DATE` (1.01 MB), `TIME` (2.01 MB) and `TIMESTAMP` (2.76 MB). It returns `TIME` as bigint
  microseconds, but `DATE` and `TIMESTAMP` as milliseconds. SQLite's own date functions expect seconds, so SQL using
  them must convert first.
- The engine and the app run their unit tests in one fixed time zone, set in `vitest.config.ts`. It is not UTC, so code
  wrongly using local time fails on every machine.
- Audit of the 166 MB CSV in WebKit: about 8 s with csv-parse (was about 14 s) and 3 s with Rust. Peak 0.87 GB with
  csv-parse (1.56 GB in one of three runs) and 1.2 GB with Rust. Chromium with Rust: 3.3 s, 0.23 GB.

Rejected: doing the audit and the load in one pass. It only helps while type inference is in JavaScript, and it
conflicts with moving inference to Rust, where reading the file a second time costs little.

Outstanding, in the suggested order:

1. Test the released app. The date and time storage has only been tested in Node, against real SQLite and DuckDB, not in
   a browser on OPFS. Re-audit a data view, load it into SQLite, then set `INVESTIGATE_STORE_CONNECTOR_ID` to DuckDB and
   load it there. Check that dates, times and date-times show correctly on desktop and on the iPhone. (Done.)
2. Measure the audit and the investigate load on the iPhone with the released code. The audit took 17.5 s on the
   iPhone 13. The load took 28.3 s with SQLite and 21.2 s with DuckDB. Use Safari's Web Inspector for memory: the pencil
   beside 'Enabled Timelines', tick Memory, untick Screenshots, and untick 'Stop recording once page loads'.
   (Done.)
3. Report parse issues from the Rust parser, such as a quote left open. Rust is now the default, and `csv-core` reports
   none itself, so the preview gives no warnings for a malformed file. The Rust reader would have to detect them. This
   is the most important code item. (Done 2026-12-02. The Rust reader finds a quote inside a value, text after a closing
   quote and a quote never closed, in a preview and in a full read. Every parser now skips a record it cannot read in a
   full read and reports it, so an audit lists the issues and a load reports them as errors.)
4. Read dates with a numeric time zone. `2023-12-31 10:11:12 +05:30` stays text, because the delimiters split the
   offset, so such a column doesn't sort as dates. `Z` and `UTC` are read. Once fixed, those values show converted to
   UTC, because the store keeps no offset. (Not done, decision pending.)
5. Read times with milliseconds and no zone. `10:11:12.123` and `10:11:12.123Z` stay text, because `ss` is split on ':'
   only. Both are recorded as today's behaviour in `inferenceCases.json`, so a fix changes those two cases. (Not done.)
6. Fix the time zone in the test runs of the store connectors, as the engine and the app do in `vitest.config.ts`. They
   pass today in UTC, New York, Tokyo and Auckland, but only by hand. (Done: all three set `Europe/Madrid` in
   `vitest.config.ts`.)
7. One-time port of `classifyValue` and `convertValue` to Rust, so the audit returns only the column summary and no
   value crosses into JavaScript. Most of the audit's time is inference, so this is what would make Rust much faster.
   Later changes then go into both. Both must pass `inferenceCases.json`. Changes decision 12. (Needs the user's OK.)
8. Profile the audit again for the next hotspot before the port, so the port is of the simplest code. (Done in effect:
   see Audit speed in JavaScript under Done. Profile again before any port.)
9. Send Arrow batches from Rust to DuckDB for the load (already under Later). One block of bytes per batch, with no
   per-value JavaScript. Helps DuckDB only, because SQLite binds values one at a time. Needs item 7. Columnar and
   packed-block load paths were tried in JavaScript and added little speed. (Not done.)
10. Keep the downloaded file in OPFS during the audit, so the load reads it locally. Low value while 'Waiting for data'
    is under 1.5 s, but useful for slow connections or connectors with rate limits. (Not done.)
11. Other formats. A parser tool declares its formats in `dataFormatIds`, and the format list already holds JSON, JSON
    Lines, Parquet and Excel. Parquet could read through DuckDB. This widens what users can open more than another CSV
    parser would. Papa Parse and uDSV were looked at and rejected: they add nothing the two parsers don't have. DuckDB's
    own CSV reader is the one option worth revisiting. JSON and JSON Lines now have a parser,
    `dpuse-tool-streamparser-json-parser` (alpha). Parquet and Excel have none. (Partly done. Needs the user's
    decision.)
12. Review the pinned DuckDB and Arrow versions at each DuckDB release, for security fixes and a supported production
    release. Neither is offered by 'npm run check' any more. See the TODO at the top of the connector's `src/index.ts`.
    As of 2026-12-01 DuckDB's npm `next` is 1.33.1-dev124.0 and `latest` still 1.33.1-dev57.0. apache-arrow is at
    21.2.0, but DuckDB still depends on 17. (Ongoing.)
13. `eslint-plugin-n` 18.5.0 flags the browser's `Worker` as an experimental Node feature, which is a false alarm. Any
    other repo using `Worker` gets the same lint error when it updates, and needs the same disable comment with a
    reason. (Done.)

### D ─ Sort, filter and group in investigate

The connectors and `queryRecords` support all three. The panel only pages: `InvestigateDataPanel.vue` queries with no
filters, sorts or groups. `TransformDataPanel.vue` is a mock-up with hard-coded columns. Needs the user's decision on the
screen design. (Not done.)

### F ─ Investigate engine setting

Each data view now has a Store select on File, with Auto (dpuse-app 1.0.333). `INVESTIGATE_STORE_CONNECTOR_ID` is still
the default when none is chosen. Still to do: a confirmation before the larger DuckDB download. (Partly done.)

### G ─ Data view workflow follow-ups

1. Test on a real iPhone, on DuckDB, and with an older audited data view, a chosen type surviving a return to File, and
   the Columns detail. Save, Discard, leaving and reloading were driven in Chromium on SQLite at phone and desktop size,
   and in WebKit at phone size, where the test browser has no OPFS, so records were not checked there. (Not done.)
2. Check the file's date before a load. (Done, see Done.)
3. Keep the per-column counts of values that did not fit. (Done, see Done.)

### H ─ Store connector evaluation

Evaluated 2026-11-14. Sizes and timings for the released connectors come from this plan. PGlite's come from its docs
and third-party pages, and are unverified.

| Store                  | State                                 | Download (gzipped)      | Memory to start | Stored size        | Tabs                       | Features                                                   |
| ---------------------- | ------------------------------------- | ----------------------- | --------------- | ------------------ | -------------------------- | ---------------------------------------------------------- |
| Dexie (IndexedDB)      | Released, 1.0.135                     | 43 KB, the whole bundle | Not measured    | Largest            | Every tab at once          | Fewest. Groups and sorts in memory, so suits smaller data. |
| SQLite Wasm            | Released, 1.0.134, default            | 0.4 MB `.wasm`          | 15–30 MB        | Smaller than Dexie | One (Web Lock, decision 8) | SQL. Groups 1M rows in 0.9–1.4 s. A date takes 3.60 MB.    |
| DuckDB Wasm            | Released, 1.0.155                     | 8.4 MB `.wasm`          | 180–390 MB      | Smallest           | One (Web Lock, decision 8) | Most. Groups 1M rows in about 15 ms. A date takes 1.01 MB. |
| PGlite (Postgres Wasm) | Planned, disabled in the Store select | About 3 MB+, unverified | Not measured    | Not measured       | Multi-tab worker, built in | Postgres SQL and extensions. Safari has IndexedDB only.    |

Stored sizes are for the same 375,000 values (see A2, stored forms).

Not store connectors:

- TinyBase. It holds the whole dataset in memory and saves a copy to IndexedDB or OPFS, so it suits small reactive
  state, not data views. It already runs the workspace store (decision 13). A TinyBase store connector would duplicate
  Dexie with a lower size limit.
- RxDB. A document store on the same browser storage as Dexie, with no SQL. Its fastest storage (OPFS) is paid
  (Premium). RxDB's own benchmarks claim about 4 times IndexedDB on large queries, but slower small writes, and compare
  only against IndexedDB, not SQLite, DuckDB or PGlite. Not worth adding unless Premium measures faster than the stores
  above. See TODO 3 for its possible part in sync.

TODOs:

1. PGlite. Build and measure it as a fourth store connector only if Postgres SQL or its extensions are wanted. Measure
   download, memory, load and grouping at 1M rows on OPFS, as in Phase 3, in Chromium, Firefox and WebKit under the
   app's CSP. Its docs say OPFS needs a worker, and a production Vite build needs the worker format set to ES. (Not
   done.)
2. Multi-tab for every store. Today only Dexie works in every tab at once. OPFS lets one tab open a database (decision
   8), so SQLite and DuckDB answer 'heldElsewhere' in a second tab, which can take the store over with 'Use it here'.
   (Partly done.) Options to check for each store:
    - A leader tab. One tab holds the database and the other tabs send it their queries. Notion does this for SQLite,
      and PGlite's multi-tab worker does it built in.
    - wa-sqlite's `OPFSCoopSyncVFS`, which allows several connections. PowerSync reports deadlocks with it across tabs,
      unresolved when checked.
3. Sync with a remote store. A store's records stay in the browser today. Remote stores (decision 11) are separate
   connectors, not a sync of a local one. (Needs the user's decision.) Options to check:
    - RxDB. Its replication keeps a local database in step with a server, and works offline. It stores through its own
      storage layer, so it would replace a store connector rather than sit on SQLite or DuckDB. Check which parts need
      Premium.
    - Dexie Cloud, which the Dexie connector already mentions.
    - TinyBase sync, as the workspace store uses (Phase 6). Suits small data only, for the same reason as above.
    - Sync services built for SQLite or PGlite, such as PowerSync or ElectricSQL.

Sources: [PGlite multi-tab worker](https://pglite.dev/docs/multi-tab-worker),
[PGlite filesystems](https://pglite.dev/docs/filesystems), [PGlite bundler support](https://pglite.dev/docs/bundler-support),
[TinyBase persisters](https://tinybase.org/api/persisters/),
[RxDB storage benchmarks](https://rxdb.info/rx-storage-performance.html),
[wa-sqlite](https://docsearch.algolia.com/mcp/docs/repo/rhashimoto/wa-sqlite),
[PowerSync deadlock report](https://github.com/powersync-ja/powersync-js/issues/785),
[Notion on WASM SQLite](https://www.notion.com/blog/how-we-sped-up-notion-in-the-browser-with-wasm-sqlite).

### I ─ Encoding checks past the first 64 KB

Agreed 2026-12-01. (Not done.)

The encoding is detected from the first 64 KB only (`detectTextEncoding` in
`tools/dpuse-tool-file-previewer/src/encoding.ts`). A file that is all ASCII there gets UTF-8 assumed, so a
Windows-1252 'é' later in the file becomes '�' and nothing says so. Two checks fix this, built on one shared routine.

1. Shared routine, in `dpuse-tool-file-previewer`. It decodes bytes in chunks with one or more encodings and, for each,
   counts the '�' characters and records where the first one is, as a byte offset and a record. It also feeds
   non-ASCII bytes to jschardet's incremental `UniversalDetector`, so a better candidate can appear late in the file.
   dpuse-shared gets one result type for both checks: the bytes checked, each encoding's count and first bad place, and
   the detected candidates.
2. Check before auditing, when the user asks. A Check menu in the Compare Encodings dialog, with the Audit menu's
   sizes (64 KB, 1 MB, 10 MB, 100 MB, All) and sizes at or past the item's size dimmed. It runs a new file previewer
   action beside `previewFile` that only decodes: no parsing and no type inference, so it is far quicker than an
   audit. It shows each candidate's count and first bad place, with a link to it, and any newly detected candidate.
   The user picks the encoding, then audits once.
3. Check during the audit, as the safety net. Both CSV parser tools already decode in chunks while auditing. They pass
   the chunks through the shared routine for the chosen encoding only. Detection carries on only when the first 64 KB
   gave no evidence or was unsure. The Encoding select and the audit status then warn, for example "Audit found 37
   characters UTF-8 can't read. Windows-1252 fits better", with a link that opens Compare Encodings at the first bad
   record. The values audited were read with the wrong characters, so the user changes the encoding and audits again.
   That second pass happens only when the encoding was wrong. (Part done 2026-12-02: both CSV parser tools count the
   '�' characters in all an audit or a load reads, and the data view summary shows the counts. Not done: the shared
   routine, detection past the first 64 KB, and the warning with its link.)

Not planned: decoding with several encodings during the audit, which would slow every audit, and changing the encoding
without the user choosing it.

Repos: dpuse-shared (result type, new previewer action), dpuse-tool-file-previewer (routine, detection, action), both
CSV parser tools (counting during the audit), dpuse-engine and the file connectors (passing the action and result
through), dpuse-app (Check menu in Compare Encodings, warning and link in the Encoding select and status).

Done when: a file that is ASCII for its first 64 KB and Windows-1252 later is caught by both checks, the counts match
between them, an audit with the right encoding costs no measurable extra time, and lint and tests pass in every repo.

### J ─ Other outstanding work

Gathered on 2026-12-01 from the sessions of 14 November to 1 December and an older dpuse-app list, each checked against
the code that day. Items marked "Needs the user's OK" were proposed and not yet agreed.

dpuse-app:

1. Connections: Delete Connection and Hide in the connection detail confirm, then do nothing (TODOs in
   `selectConnection/SelectConnectionList.vue`). (Not done.)
2. Accessibility: the connection card's Open action has no row name, and `ConfigCard.vue` falls back to hard-coded
   English 'Delete', 'Open' and 'Information'. (Not done.)
3. `SelectItemPanel.vue` declares `infoString` and shows it, but never sets it. (Not done. Needs the user's OK.)
4. The data view card's "Filter by {category}" pill does nothing (`DataViewList.handleFilterByCategory`). (Set aside by
   the user.)
5. iPhone: the status bar text sits beside the home indicator rather than in its own row. (Deferred.)
6. Column search opens shifted when the preview toolbar is scrolled sideways (`ColumnSearch.vue`). (Needs the user's
   OK.)
7. `SelectItemPanel` has no component test. (Not done.)
8. No notice when a data view's item is deleted or renamed: `itemChange.ts` returns 'unknown', and reuses a check for
   60 s. (Not done.)
9. No custom-character value delimiter, and no record separator as a record delimiter. (Needs the user's OK.)
10. The Auto store always uses the fixed default. Choosing by file size, and steering large files away from Dexie, is
    not built. (Needs the user's OK.)
11. JSON structure tree: no 'Read to end', 'Show more' paging rather than virtual scrolling, and not used for JSON in
    table cells. (Not done.)
12. Contextualise Data has no task steps. The user names them first. (Needs the user's decision.)
13. Share data view summaries as PDF. (Needs the user's OK.)
14. `setup/context/ContextModelPanel.vue` edits labels and descriptions without `useUnsavedWork`. (Not done.)
15. Sweeps: 10 qualified banners (`Table.vue`, `TransformDataPanel.vue`, the micromark parser tool), and about 25
    `active…`, `picked…` and `choice…` names in 16 files. (Not done.)

dpuse-shared and dpuse-engine:

1. `getInfo` returns untyped data. A common shape depends on what the Details tab should show. (Needs the user's
   decision.)
2. `describeConnection` is in the connector interface, but the engine and no connector implement it. (Needs the user's
   OK.)
3. Pass each date column's audited format to the load, rather than inferring again in `conversion.ts`. (Needs the
   user's OK.)
4. Remove the column and packed-block chunk layouts, which added little speed (TODO in `storeRecords.ts`). (Needs the
   user's OK.)

Connectors:

1. Dexie: a column empty in a table's first 100 records is typed 'unknown' and loses all its later values. (Confirmed
   bug. Not done.)
2. Dexie: filter, sort and group read the whole table into memory. Query a piece at a time after measuring memory.
   (Needs the user's OK.)
3. Dropbox, Google Drive and OneDrive list no actions, so their structure actions are not started. (Needs the user's
   OK.)

dpuse-api, dpuse-development and the other repos:

1. The `/configs` write routes in dpuse-api have no auth guard (TODO in `src/index.ts`). (Not done.)
2. This file and `WORK_IN_PROGRESS_DATA_VIEWS.md` are tracked in a public repo. (Needs the user's OK.)
3. Lint doesn't fail on warnings: no `--max-warnings 0`, and four rules are 'warn' (`lintCode.ts`). (Needs the user's
   decision.)
4. Two comment labels in `documentQualitySecurity.ts` use an em dash instead of '─'. (Not done.)
5. End-to-end tests are switched off in dpuse-app's CI (TODO in `ci.yml`). (Needs the user's OK.)
6. The github profile repo is public, so the config check reports its ci, codeql and publish workflows as missing.
   Skip them for type 'github'. (Needs the user's OK.)
7. `unicorn/prefer-options-parameter` disable comments in dpuse-api (`anthropic.ts`, `openAI.ts`) give no reason. (Not
   done.)
8. Try Oxlint in dpuse-shared, and move `extractOperationsFromSource` to oxc-parser. (Needs the user's OK.)
9. Run a one-off `stableTypeOrdering` type check in dpuse-shared and dpuse-app. (Needs the user's OK.)
10. Vapor: migrate dpuse-app and build the vue-project demo once Vue 3.6 is stable (3.5.46 is the latest). (Waiting.)
11. Regenerate the dpuse-resources README, which still has the "three core activities" text and "TypeScript 6.0.3 or
    later". (Not done.)

## Phase 5 ─ Keep local data

Repo: `dpuse-app`.

1. Call `navigator.storage.persist()` the first time the user saves work or a load into a store finishes, and only
   while `navigator.storage.persisted()` is false. Don't ask again straight after a refusal.
2. Firefox shows a prompt, while Chrome and Safari decide by themselves. A WebKit bug reports that Safari 17 always
   answers no. Treat a refusal as normal, not as an error.

Done when: the call happens once at the right moment and the app behaves the same whatever the answer; lint and tests
pass.

## Phase 6 ─ Workspace sync for signed-in users

Repos: `dpuse-api`, then `dpuse-app`.

1. In `dpuse-api`: add a Durable Object class that extends TinyBase's `WsServerDurableObject`. Its `createPersister`
   returns this persister:
   `createDurableObjectSqlStoragePersister(createMergeableStore(), this.ctx.storage.sql, { mode: 'fragmented' })`.
   Add the class to `wrangler.jsonc` under a new migration tag in `new_sqlite_classes`. Use one object per account for
   now (`idFromName(accountId)`).
2. Check sign-in before routing to the object. A browser can't set an `Authorization` header on a WebSocket, so agree
   with the user how the token travels (a short-lived token in the URL, or a subprotocol), then verify it with the
   same secret as `verifyAuthorisationToken` in `src/token.ts`. The account in the token must match the requested
   workspace.
3. In `dpuse-app`: for a signed-in user, start a `createWsSynchronizer` on the workspace store after the session
   check. Stop it on sign-out or account change. Guests stay local only.
4. When the connection drops, keep working locally. The synchroniser catches up when it reconnects.
5. Before syncing, check the size of a saved data view config. Its sample (`sampleConfig`) holds up to 64 KB of text,
   and records only for an item with no text, as plain values. Each config is one cell, and a Durable Object row is
   limited to 2 MB. Measure a large config before syncing. (Not done.)

Done when: two browsers signed in to the same account see each other's saves; a signed-out user's work never leaves
the browser; a token for another account is refused; lint and tests pass in both repos.

## Later (not in this plan)

- Rust parser sends Arrow IPC batches straight to DuckDB, in place of JS values. This keeps decision 12, because Rust
  only formats the batches.
- Transform, and a transformed result used as the source of another data view.
- Parquet export.
- Shared Parquet snapshots on R2 (decision 15).
- Sharing a workspace with other users: one Durable Object per shared workspace, with membership checks.
- MotherDuck and other remote store connectors (decision 11).

## Later ─ Review data warnings

To be reviewed. Two kinds of warning would show in one list in the app, sensitive data first because it carries the
most risk. The engine already reports invalid values, mixed formats, uneven rows, padded values, mixed currencies and
number-like ID columns, so those are not listed here.

### Sensitive data

Mostly personal details covered by privacy law (GDPR and similar).

- Email addresses. Builds on the email text check, and flags the column as personal data rather than only typing it.
- Phone numbers. Too varied to be a type, but good enough for a warning.
- National ID numbers, such as US Social Security, UK National Insurance or Spanish DNI. Several have check digits, so
  they can be detected reliably.
- Bank details: IBANs, and UK sort codes with account numbers.
- Payment card numbers. 13 to 19 digits, a real card prefix (4 for Visa, 51–55 for Mastercard) and a valid Luhn check
  digit. One in ten random numbers passes the Luhn check, so flag a column only when nearly all its values pass. The
  values are all digits and are read as numbers before the text checks run, so this check sits with number
  detection. The card industry's rules (PCI DSS) restrict where full card numbers are stored, and a data view's
  sample is saved and may sync to the cloud, so the warning should let the user leave the column out or hide it.
- Dates of birth: a date column named 'birth' or 'dob' whose dates fit a person's age.
- Personal names and street addresses: from the column name only ('first_name', 'address'), because the values
  cannot be told apart from other text.
- Passwords, API keys and tokens: long random-looking strings, or a column named 'password', 'secret' or 'token'. A
  leaked key is an immediate security risk.
- Exact locations: latitude and longitude pairs precise enough to pinpoint a home.

### Data quality

- Duplicate rows: whole records repeated, common when files are joined or exported twice.
- A unique column with repeats: a column that is almost all unique, like an ID, with a few duplicates.
- A column with only one value: often a leftover export field.
- A mostly empty column, such as over 90% blank.
- Outliers: numbers far outside the column's normal range, such as an age of 999.
- Dates out of range: far in the future or the distant past, such as 1900-01-01 used as a placeholder.
- Placeholder values: repeated stand-ins such as '0', '-1', '9999', 'N/A' or 'TBD' that are not read as empty.
- Mixed text case, such as 'London', 'LONDON' and 'london', which split counts and groupings.
- Similar spellings, such as 'Untied Kingdom' beside 'United Kingdom'.
- Broken characters, such as 'Ã©' where 'é' was meant, a sign the encoding was read wrongly.
- Repeated or blank column names.

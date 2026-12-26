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
  the parser saved with its preview. Both read the stream in 1 MB slices (`MAX_SLICE_BYTE_COUNT`), because WebKit
  hands over pieces of about 18 MB, and parsing one at once took an iPhone tab past its memory limit. The Rust tool
  finds malformed quotes itself, because `csv-core` never reports a parse error. Both leave out a record they cannot
  read and report it as an issue, in a preview and in a full read.

## Open items

### A2 ─ Audit performance

- Parsing alone, without the audit, takes about 0.7 s with Rust and 5.7 s with csv-parse in WebKit. Most of the
  audit's time is type inference in JavaScript, not parsing.

How inference works:

- `classifyValue` (`src/dataTypes/inference/classification.ts`) says what a value is, for counting. The preview and the
  audit count through `src/dataTypes/columnTally.ts`. `convertValue` (`src/dataTypes/conversion.ts`) reads a value as
  its column's audited type for the load, with no guessing. `tests/fixtures/inferenceCases.json` holds 334 values and
  their expected results, and 57 columns of values with what the audit gives for each, as plain data, for the Rust port
  to pass too. It also lists the 25 characters that are whitespace (`whitespaceCodePoints`), which are the ones
  JavaScript's `trim()` and `\s` take. Rust's own `trim()` differs: it trims U+0085 and keeps U+FEFF, so the port trims
  by the list.
- Column rules: blanks are left out of the 70%. The 70% applies to the main type (numeric, temporal), and the column
  takes the widest subtype present. A column under 70% is text, so nothing is lost. A column of only void values stays
  'unknown'. `invalidValueCount` counts the values that do not fit, which load as null.
- Columns record `formats` (a count per format, for dates, numbers and booleans), `dateOrderId`, `decimalSeparatorId`
  and `formatIssueIds`. A column's unambiguous values settle how its ambiguous ones (`03/04/2024`, `1,234`) are read.
  With no proof the browser's locale decides, and the column's Formats tab says why the column is unclear.
- A blank value in a text column now loads as null rather than an empty string.
- A date, date-time or time with no time zone is taken as UTC, so the same text stores the same value in every browser,
  and investigate shows every date in UTC. A value with a time zone is therefore shown converted to UTC.
  `LOAD_FORMAT_VERSION` in `dpuse-app/src/state/dataViewLoads.ts` is raised when stored values change meaning, so
  existing loads run again.
- Stored forms, chosen by measuring 375,000 values. SQLite has no date type, and its docs leave the choice to the
  application: a date is a whole number of days since 1970 (3.60 MB against 6.46 MB as text), a date and time is
  milliseconds since 1970 (5.02 MB against 9.72 MB), and a time is milliseconds since midnight (4.28 MB against 7.20 MB
  with milliseconds). `isDayNumber` on a stored column marks day numbers, so a date column loaded earlier still reads
  correctly. DuckDB uses `DATE` (1.01 MB), `TIME` (2.01 MB) and `TIMESTAMP` (2.76 MB). It returns `TIME` as bigint
  microseconds, but `DATE` and `TIMESTAMP` as milliseconds. SQLite's own date functions expect seconds, so SQL using
  them must convert first.
- The engine and the app run their unit tests in one fixed time zone, set in `vitest.config.ts`. It is not UTC, so code
  wrongly using local time fails on every machine.

Rejected: doing the audit and the load in one pass. It only helps while type inference is in JavaScript, and it
conflicts with moving inference to Rust, where reading the file a second time costs little.

Decided 2026-12-23: Rust reads numbers as the TypeScript audit does, with the same two kinds and the same limits, and
no big-number library.

- A number is a 64-bit float (`f64`), unless it is a whole number beyond ±(2^53 − 1). Then it is a 64-bit integer
  (`i64`), which is the `bigint` subtype.
- A whole number beyond 64 bits is text, and so is a decimal too large for a float, such as `1e400`.
- Whole digits are read with `i64` parsing, where overflow means text, and every other number with `f64` parsing of the
  normalised text. Measured on 300,016 decimals, Rust's `parse::<f64>()` and JavaScript's `Number()` gave the same bits
  every time.
- A value that is not an exact whole number does not fit an `integer` or `bigint` column and loads as null, as
  `convertNumericValue` does.
- A percentage has its decimal point moved in the text before it is read, as `shiftDecimalPoint` does.
- An `i64` crosses to JavaScript as a `BigInt`, and to a store as a 64-bit integer, which DuckDB and SQLite already
  take.
- The port must count a number by its value, so `1` and `1.0` are one value, and must compare an `i64` with an `f64`
  exactly, not by a cast, because a column's lowest and highest values can mix the two.
- Rejected: wider integers or exact decimals. Rust would read numbers the TypeScript audit calls text, so the two would
  disagree, and no store could hold them as numbers.

Outstanding, in the suggested order:

1. Read dates with a numeric time zone. `2023-12-31 10:11:12 +05:30` and `2023-12-31T10:11:12+05:30` now read as a
   date and time, as `+05:30`, `+0530` or `+05`. They show converted to UTC, because the store keeps no offset.
   `2023-12-31 10:11:12+05:30`, with no space or `T`, stays text, because no format has that shape. (Done 2026-12-23,
   released in dpuse-engine 1.0.322.)
2. Read times with milliseconds. `10:11:12.123`, with or without `Z`, a numeric time zone or AM and PM, now reads as a
   time. In a time and in a date and time, the digits after the seconds are a fraction, so `.5` is 500 ms, and digits
   past the third are dropped. (Done 2026-12-23, released in dpuse-engine 1.0.322. dpuse-app 1.1.144 raises
   `LOAD_FORMAT_VERSION` to 4, so existing loads run again.)
3. One-time port of `classifyValue` and `convertValue` to Rust, so the audit returns only the column summary and no
   value crosses into JavaScript. Most of the audit's time is inference, so this is what would make Rust much faster.
   Later changes then go into both. Both must pass `inferenceCases.json`. Changes decision 12.
    - Done 2026-12-23, committed in dpuse-tool-rust-csv-core-parser and not released: `classifyValue`, the text
      subtype checks and the column tally, in `src/inference/`. Nothing calls them yet. `cargo test` runs the fixture's
      value cases, column cases and whitespace list, read from the dpuse-engine folder beside the tool or from
      `INFERENCE_CASES_PATH`. CI does not run `cargo test`.
    - Compared once with the TypeScript on generated data, with no difference: 721,035 values, 313,731 texts against
      the 16 text subtypes, and 9,000 columns. The generators were temporary and are not in any repo.
    - The caller passes the locale's decimal separator and date order, because WebAssembly cannot ask the browser.
    - Characters are classed by a table generated from V8 (Unicode 17), in `unicode_tables.rs`, because Rust's own
      Unicode data was a version behind for 56 characters. A newer V8 needs the table generated again.
    - Done 2026-12-23, committed in dpuse-tool-rust-csv-core-parser and not released: the column profile. The Rust
      audit now gives distinct counts (exact, or estimated past 4,000 kept values), the most and least frequent
      values, the lowest and highest values, value ranges with outliers and the log scale, sizes, digit ranges,
      invalid samples, and the figures for each alternative reading (`numericReadings`, `dateReadings`).
    - Compared once with the TypeScript on 6,260 more generated columns, 260 of them with 1,500 to 90,000 values, with
      no difference on any field. No committed test covers the profile, because the fixture's column cases hold no
      profile figures.
    - `Math.floor(Math.log10(x))` is read from a table of V8's rounding points, in `javascript.rs`, so the digit
      counts and ranges do not depend on the platform's maths library.
    - The frequent values, invalid samples and formats are lists in Rust, where the TypeScript has objects, so their
      order can differ from the order JavaScript lists an object's keys in.
    - Done 2026-12-23, committed in dpuse-tool-rust-csv-core-parser and not released: `convertValue`, as
      `convert_value` in `conversion.rs`. It gives a boolean, a number, a 64-bit whole number, a time in milliseconds,
      the text as written, or nothing. Compared once with the TypeScript on 900,008 generated values, each in 15
      columns, with no difference, numbers and dates bit for bit. A Rust test holds the cases of the TypeScript's own
      `convertValue` tests.
    - Done 2026-12-23, committed in dpuse-tool-rust-csv-core-parser and not released: the tool has two new methods,
      which nothing calls yet. `auditStream` audits every column inside WebAssembly. It holds the first record back and
      hands over each column's running type counts, so the caller decides whether it is a header, then completes the
      columns with the locale and the labels. Each column comes back under `ColumnAuditConfig`'s names, with
      `unitCounts`, `plainNumberValueCount` and `valueCount` for the caller to build unit columns from.
      `convertStream` reads each value as its column's type and hands over typed arrays a column at a time, unit
      columns included (`deriveValue` is ported). It ignores `chunkSize`: a chunk is one 1 MB slice of the stream.
    - Compared with the engine's auditor through the built WebAssembly on 6,060 generated columns, with no difference
      on any field. Timed once in Node on a generated 500,000-record, 8-column file (29.6 MB): about 1.2 s the
      current way and 0.68 s through `auditStream`. Not measured in a browser.
    - Done 2026-12-23, released in dpuse-shared 1.0.289 and dpuse-engine 1.0.324: the audit can call `auditStream`.
      `ParserInterface` has an optional `auditStream`, and `ConnectorUtilities` an optional `completeStreamAudit`.
      `auditObjectContentWithParser` uses the two when the parser has the first and the connector passes the second,
      and audits the records the current way for declared columns and nested formats. The engine's
      `completeStreamAudit` does the header detection, labels and unit columns from what the tool returns.
    - Compared once: the built WebAssembly auditor feeding the engine's `completeStreamAudit` against the engine's own
      auditor on 7,404 generated audits, with and without headers, whole and partial, with no difference. The engine's
      auditor sets some keys to `undefined` where the new path leaves them out.
    - Done 2026-12-23: the four connectors that call `auditObjectContentWithParser` pass `completeStreamAudit`,
      released as application-emulator 1.0.192, file-store-emulator 1.0.401, local-files 1.0.7 and opfs 1.1.107. Only
      an item whose resource declares no columns takes the new path.
    - Done 2026-12-23: the tool is released as 1.0.143 with `auditStream` and `convertStream`.
    - Benchmarked 2026-12-23 in the live app (`npm run benchmark:parsers` in dpuse-app, medians of 5 runs on
      WDICSV.csv, 198.5 MB and 396,970 records). The Rust audit takes the new path: "Auditing values" is 0.06 s and
      "Parsing", which now includes the auditing, is 4.23 s, for an audit of 4.74 s. That is the fastest: Supacsv
      takes 6.00 s (0.78 s parsing, 4.71 s auditing) and Papa Parse 6.51 s (1.40 s, 4.56 s). Rust reads the same file
      in 1.19 s in the load, so auditing inside WebAssembly costs about 3 s against about 4.6 s in JavaScript, a
      smaller gain than the Node timing suggested. The benchmark's "Audit MB/s" for Rust is no longer comparable with
      the other parsers', and it does not compare columns or types, so the audit's results in the app are still
      unchecked. The load is unchanged at 5.23 s. Against the 17:15 run the same day, before the new path, Rust's
      parsing and auditing together fell from 6.12 s to 4.29 s, and no other parser moved by more than 0.2 s.
    - Profiled 2026-12-23 in Node on the same file (3.8 s to read and audit): reading 0.8 s, classifying each value
      1.06 s, the column profile 1.1 s, tallying by type and format 0.4 s, the rest 0.5 s. No single hot spot. 66 of
      the 70 columns are decimals with tens of thousands of distinct values, so the values kept hardly save a
      classification. Hashing is only about 0.15 s.
    - Done 2026-12-23, released in the tool as 1.0.144: two fixes from the profile. A plain number's format id, and a
      separated number's normal form, are written into one string, not built with `format!` (about 0.53 s). The maps
      looked up for every value use `rustc-hash`, and a format's count is looked up once where it was twice (about
      0.17 s). Reading and auditing fell from 3.84 s to 3.07 s in Node, with the audit's output unchanged on the file
      and on the 7,404 generated audits. Not measured in the app. `cargo fmt` and Clippy are not installed, so neither
      was run.
    - Tried and not kept: tallying a batch a column at a time (about 0.04 s), and `wasm-opt` at `-O3` and `-O4` (no
      difference).
    - Not done: the last of the second. Nothing left is worth more than about 0.05 s without a rewrite. The one with
      size is the memory allocated for each new value (about 0.15 s), which needs a classification that does not own a
      string. A first step, done 2026-12-24 and released in the tool as 1.0.147, reuses a value's classification where
      one is spare (about 0.035 s). The CSV reading loop was reworked with the load, from 0.77 s to 0.36 s.
    - Done 2026-12-24, released in the tool as 1.0.147: the tool takes the audit and convert types from dpuse-shared,
      and no longer defines its own copies.
    - Done 2026-12-23: the load calls `convertStream`. The engine passes the columns and the header setting as
      `typedColumns`, dpuse-shared calls `convertStream` when the parser has it and the format is delimited text, and
      the engine builds its store chunks from the typed arrays. The tool also hands over the header, which the engine
      checks against the columns, and a count of the values that did not fit each column. Released as the tool
      1.0.145, dpuse-shared 1.0.290, dpuse-engine 1.0.325 and the connectors application-emulator 1.0.193,
      file-store-emulator 1.0.402, local-files 1.0.8 and opfs 1.1.108. Checked through the real WebAssembly against
      the current load: 3,027 loads as records, columns and packed columns, 844,944 values, no differences. Reading
      and converting the benchmark file in Node, without storing, fell from 2.20 s to 1.41 s as packed columns, 2.41 s
      to 1.72 s as columns and 2.19 s to 1.81 s as records.
    - Measured 2026-12-23 in the app with those versions: the typed load gained almost nothing. Rust's load was 5.09 s
      (parsing 1.40 s, converting 0.53 s, storing 2.72 s), behind Supacsv at 4.71 s and Papa Parse at 4.77 s. The app
      loads into SQLite, which takes records, so the engine turned every typed array back into records through a
      callback for each value. A typed chunk was one 1 MB slice of the file, about 2,000 records where a chunk was
      10,000, and storing was 0.11 s slower.
    - Done 2026-12-24, released as the tool 1.0.146 and dpuse-engine 1.0.326: three fixes. The engine fills the
      records straight from the typed arrays with counted loops, a column at a time (writing each record whole was
      slower). The tool gathers a load's records until there are `chunkSize` of them, 10,000 by default. The reader
      takes a value that is whole in its chunk, plain or quoted with no quote inside it, straight from the text into
      the batch, with one copy where there were three, and a value with nothing in it skips the text checks. csv-core
      still reads a value split across chunks, an escaped quote, a malformed value and the text's last value. Every
      value of the benchmark file that is not empty is quoted, numbers included, so the quoted path is what counted.
      Reading alone fell from 0.77 s to 0.36 s in Node. Checked: the old reader against the new on 800,000 generated
      inputs with random chunk splits, and on the benchmark file at random chunk sizes, with no differences in values,
      counts, line numbers or issues, and the 3,027-load comparison again.
    - Measured 2026-12-24 in the app (WDICSV.csv, medians of 5 runs): Rust is the fastest for both. Audit 3.32 s
      (parsing with auditing 3.08 s), against Supacsv 5.71 s and Papa Parse 6.10 s. Load 4.07 s (parsing with reading
      values as their types 0.90 s, converting 0.25 s, storing 2.66 s), against Supacsv 4.29 s and Papa Parse 4.72 s.
      Storing is about 2.6 s for every parser and Rust's is still 0.06 s above the others.
    - Not explained: in a first benchmark attempt on 2026-12-24 one Rust load stopped at 157,750 records (41%) and
      never finished. It did not repeat in the next run's five Rust loads, and the reader checks found nothing. A
      stalled download would look the same, which is not confirmed.
    - Done 2026-12-24, released 2026-12-25 as dpuse-shared 1.0.292, dpuse-engine 1.0.327, the tool 1.0.147 and the
      connectors application-emulator 1.0.194, file-store-emulator 1.0.403, local-files 1.0.9 and opfs 1.1.109: a source
      that declares its columns' types is audited in Rust too. dpuse-shared hands `completeStreamAudit` the declared
      columns, the engine passes them to the parser, and Rust takes each declared type in place of the one the values
      suggest, as `applyDeclaredType` does. Checked against the engine's auditor on 7,404 generated audits with every
      type and subtype declared, with no differences. `classifyRecordValues` is not ported, and need not be: it reads
      the 20 or so records of a preview that are already parsed, in the engine, which does not load the parser.
    - Done 2026-12-24, released with the same versions: `inferenceCases.json` has `profileCases`, 20 columns whose
      profile both the engine's tests and the Rust tests check, so the two column profiles are held to one answer.
    - Done 2026-12-25: the D3 DSV parser is dropped. It had nothing the other three JavaScript parsers lack. Adaltas
      has the most features and is the slowest, Papa Parse is the established one, and Supacsv is the fastest but was
      first published on 2026-12-08. Its config is deleted from the API and its repository is gone from GitHub. Its
      source is kept in `tools/_ARCHIVE`.
    - Done 2026-12-25, released as the Supacsv tool 1.0.105: empty values become nulls in place, the tool takes
      Supacsv's records through its callback, and line endings are counted four bytes at a time. Reading the benchmark
      file fell from 0.53 s to 0.38 s in Chrome, against 0.30 s for the library alone. The old tool and the new return
      the same records for the whole file. Slice sizes from 256 KB to 32 MB made no difference.
    - Done 2026-12-25, released as the tools Supacsv 1.0.105, Papa Parse 1.0.103, Adaltas 1.0.147 and Rust 1.0.148:
      cancelling a stream that has already failed, or that fails to cancel, no longer leaves an error nothing handles.
    - Not done, and decided against: letting Supacsv build its row readers from text. The app's script policy blocks
      it, the permission cannot be given to one tool, and it is worth about 0.08 s. The two blocked-script lines stay
      in the console. Supacsv's typed columns and column projection are dropped too.
    - Done 2026-12-25: `scripts/benchmarkParserSteps` in dpuse-app times each parser step by step in the installed
      Chrome, through dpuse-shared's and the engine's own code, under the app's script policy, with the file replayed
      from memory. It has builds of each tool with clocks around its steps, loads into the SQLite and DuckDB
      connectors' own builds, and can fetch the file at a set speed. Node timings did not predict the app, so Node is
      no longer used to compare parsers.
    - Measured 2026-12-25 with it (WDICSV.csv, 2 MB pieces, medians of 3 runs, seconds), for Adaltas, Papa Parse,
      Supacsv and Rust in that order. Reading: 7.11, 1.15, 0.39, 0.36. Classifying and tallying: 3.74, 4.34, 4.42,
      about 2.3. Completing the columns: 0.20, 0.20, 0.20, 0.05. Audit: 11.28, 5.91, 5.26, 2.99. Converting and
      shaping a load as records: 0.51, 0.66, 0.69, about 0.66, and as Arrow columns: 0.58, 0.71, 0.72, about 0.46.
      Storing: about 2.5 into SQLite and 1.1 into DuckDB, whichever parser reads. Adaltas spends 1.55 s of its reading
      writing nulls through its `cast` hook, and read in 17.5 s when the pieces were 64 KB. Loading the decoder tool
      and each parser tool takes a few milliseconds from a local server, which says nothing about a real download.
    - Found 2026-12-25: with Chrome's DevTools open, WebAssembly runs in a slow debugging mode. The Rust audit of the
      benchmark file took 7.3 s in the app with DevTools open and 3.1 s of parsing with it closed, and the harness
      showed the same (6.88 s against 2.87 s). JavaScript parsers are not affected. Time the app with DevTools closed.
    - Found 2026-12-25: loading into a SQLite table that is already there takes about 10 s for the benchmark file,
      against about 2.5 s into a new table, because the old table is dropped inside the load's transaction. DuckDB
      shows no such cost. The app does not meet it: `loadDataViewRecords` gives every load a table of its own
      (`<data view id>-<random id>`) and drops the earlier table afterwards, outside the load. The app's storing time
      is 0.1 to 0.45 s longer than the harness's in every benchmark run, which is not explained: each run is a new
      guest, so there is no earlier table to drop.
    - Done 2026-12-25, released 2026-12-26 as dpuse-shared 1.0.293 with the connectors application emulator 1.0.195,
      file store emulator 1.0.404, local files 1.0.10 and OPFS 1.1.110: dpuse-shared's audit checks every byte of
      delimited text for quotes, so a stop can end at a record. It now works out whether a quote is open four bytes at
      a time until a limit or a stop is near. On the benchmark file, where about one byte in ten is a quote or a line
      break, the check fell from about 0.29 s to about 0.10 s for every parser's audit. A first version that only
      skipped words with no quote or line break in them gained nothing on this file.
    - Measured 2026-12-25 in the app (WDICSV.csv, medians of 5 runs, loads into each store). Audit: Rust 3.8 s,
      Supacsv 5.8 s, Papa Parse 6.6 s, Adaltas 12.8 s. Load into SQLite and into DuckDB: Rust 5.00 s and 3.67 s,
      Supacsv 5.25 s and 4.05 s, Papa Parse 5.39 s and 4.32 s, Adaltas 11.83 s and 11.14 s. Storing is 2.6 to 2.9 s
      into SQLite and 1.2 to 1.4 s into DuckDB. The app's figures agree with the harness's.
    - Measured 2026-12-26 with the harness and in the app, on dpuse-shared 1.0.293 (WDICSV.csv, medians of 5 runs,
      seconds), for Adaltas, Papa Parse, Supacsv and Rust in that order, the harness first and the app second.
      Audit parsing: 7.36 and 7.91, 1.25 and 1.25, 0.51 and 0.48, 2.82 and 2.94. Auditing values: 3.94 and 3.98, 4.49
      and 4.58, 4.69 and 4.71, 0.05 and 0.06. Audit: 11.29 and 12.03, 5.75 and 6.11, 5.20 and 5.43, 2.88 and 3.24.
      Load into SQLite: 10.80 and 11.73, 4.31 and 4.74, 3.72 and 4.14, 3.85 and 4.04. Load into DuckDB: 9.43 and
      10.47, 3.02 and 3.56, 2.23 and 3.26, 1.87 and 3.33. Storing: 2.5 to 2.7 into SQLite in both, and into DuckDB
      1.0 to 1.15 in the harness and 1.2 to 1.3 in the app.
    - Found 2026-12-26: the harness and the app agree step for step, within 0.15 s, and their totals differ by the
      wait for the download, which the harness does not have. Two differences are not explained: Adaltas parses 0.55
      to 0.8 s slower in the app, and storing into DuckDB is 0.12 to 0.21 s slower in the app. The app's run of 25
      December was slower than the harness in auditing values and storing too, which the run of 26 December was not,
      so those gaps were that run, not the app. The faster audit scan shows in the app: audit parsing fell from 1.43
      to 1.25 s for Papa Parse, 0.64 to 0.48 s for Supacsv and 3.24 to 2.94 s for Rust.
    - Done 2026-12-26, released as dpuse-shared 1.0.294, the Rust tool 1.0.149, dpuse-engine 1.0.328 and the
      connectors application emulator 1.0.196, file store emulator 1.0.405, local files 1.0.11 and OPFS 1.1.111: the
      Rust parser's auditing and converting are timed apart from its parsing. The tool audits and converts a batch at
      a time, so it reads the clock around each batch, a few hundred times for the benchmark file, and reports the two
      totals. Converting includes taking the values out of WebAssembly. dpuse-shared takes the auditing off the
      parsing time, and the engine adds the parser's converting to its own. Totals are unchanged.
    - Measured 2026-12-26 with the split, for Rust (WDICSV.csv, medians of 5 runs, seconds), the harness first and the
      app second. Audit: parsing 0.48 and 0.47, auditing values 2.28 and 2.55, total 2.77 and 3.39. Load into SQLite:
      parsing 0.37 and 0.39, converting values 0.79 and 0.80, storing 2.55 and 2.69, total 3.72 and 4.27. Load into
      DuckDB: parsing 0.37 and 0.43, converting values 0.56 and 0.50, storing 0.96 and 1.18, total 1.88 and 3.65.
      Before the split the app showed parsing 2.94 and auditing values 0.06. Rust's parsing now matches Supacsv's
      (0.48), and its auditing is about half of the JavaScript audit's 4.6 to 4.7.
    - Found 2026-12-26, not explained: Rust's auditing is 0.27 s slower in the app than in the harness (2.55 against
      2.28), while its parsing is the same in both.
4. Send Arrow batches from Rust to DuckDB for the load. (Done 2026-12-24, released 2026-12-25 with the same versions and
   the DuckDB connector 1.0.162.) A store that asks for the `arrowColumns` layout, as the DuckDB connector now does, is
   handed each column as Arrow keeps it: a validity bit for each value and one block of values in the column's Arrow
   type, with text as UTF-8 bytes and offsets. Rust builds the blocks, the engine passes them on untouched, and the
   connector wraps them with `makeData`, so no value is read in JavaScript. A source whose parser makes no Arrow columns
   gets packed columns, as before. The connector still writes the Arrow table to IPC bytes for DuckDB, which copies
   blocks and reads no value, so Rust does not write the IPC format itself, which would need the Arrow crate. Checked in
   Node against real DuckDB: 400 generated loads of every type, 211,092 values, the same table from records, packed
   columns and Arrow columns. The benchmark file (4 text and 66 decimal columns) loads into DuckDB in 2.50 s, from 2.69
   s as packed columns: building the Arrow table fell from 0.14 s to 0.035 s, and DuckDB's own insert is 1.57 s either
   way. Not measured in the app, which loads into SQLite. Helps DuckDB only, because SQLite binds values one at a time.
5. Keep the downloaded file in OPFS during the audit, so the load reads it locally. Low value while 'Waiting for data'
   is under 1.5 s, but useful for slow connections or connectors with rate limits. (Not done.)
6. Other formats. A parser tool declares its formats in `dataFormatIds`, and the format list already holds JSON, JSON
   Lines, Parquet and Excel. Parquet could read through DuckDB. This widens what users can open more than another CSV
   parser would. Papa Parse and uDSV were looked at and rejected: they add nothing the two parsers don't have. DuckDB's
   own CSV reader is the one option worth revisiting. JSON and JSON Lines now have a parser,
   `dpuse-tool-streamparser-json-parser` (alpha). Parquet and Excel have none. (Partly done. Needs the user's
   decision.)
7. Review the pinned DuckDB and Arrow versions at each DuckDB release, for security fixes and a supported production
   release. Neither is offered by 'npm run check' any more. See the TODO at the top of the connector's `src/index.ts`.
   As of 2026-12-03 DuckDB's npm `next` is 1.33.1-dev127.0 and `latest` still 1.33.1-dev57.0. apache-arrow is at
   21.2.0, but DuckDB still depends on 17. (Ongoing.)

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

### H ─ Store connector evaluation

Evaluated 2026-11-14. Sizes and timings for the released connectors come from this plan. PGlite's come from its docs
and third-party pages, and are unverified.

| Store                  | State                                 | Download (gzipped)      | Memory to start | Stored size        | Tabs                       | Features                                                   |
| ---------------------- | ------------------------------------- | ----------------------- | --------------- | ------------------ | -------------------------- | ---------------------------------------------------------- |
| Dexie (IndexedDB)      | Released, 1.0.135                     | 43 KB, the whole bundle | Not measured    | Largest            | Every tab at once          | Fewest. Groups and sorts in memory, so suits smaller data. |
| SQLite Wasm            | Released, 1.0.134, default            | 0.4 MB `.wasm`          | 15–30 MB        | Smaller than Dexie | One (Web Lock, decision 8) | SQL. Groups 1M rows in 0.9–1.4 s. A date takes 3.60 MB.    |
| DuckDB Wasm            | Released, 1.0.155                     | 8.4 MB `.wasm`          | 180–390 MB      | Smallest           | One (Web Lock, decision 8) | Most. Groups 1M rows in about 15 ms. A date takes 1.01 MB. |
| PGlite (Postgres Wasm) | Planned, disabled in the Store select | About 3 MB+, unverified | Not measured    | Not measured       | Multi-tab worker, built in | Postgres SQL and extensions. Safari has IndexedDB only.    |

Stored sizes are for the same 375,000 values (see Stored forms under A2).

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

Agreed 2026-12-01. Counting the '�' characters during an audit and a load is done (2026-12-02). (Not done.)

The encoding is detected from the first 64 KB only (`detectTextEncoding` in
`tools/dpuse-tool-file-previewer/src/encoding.ts`). A file that is all ASCII there gets UTF-8 assumed, so a
Windows-1252 'é' later in the file becomes '�'. An audit and a load read with the encoding they were given. They
never detect or suggest another one, and only report the characters they could not read.

1. Shared routine, in `dpuse-tool-file-previewer`. It decodes bytes in chunks with one or more encodings and, for each,
   counts the '�' characters and records where the first one is, as a byte offset and a record. It also feeds
   non-ASCII bytes to jschardet's incremental `UniversalDetector`, so a better candidate can appear late in the file.
   dpuse-shared gets one result type for the check: the bytes checked, each encoding's count and first bad place, and
   the detected candidates. (Not done.)
2. Check before auditing, when the user asks. A Check menu in the Compare Encodings dialog, with the Audit menu's
   sizes (64 KB, 1 MB, 10 MB, 100 MB, All) and sizes at or past the item's size dimmed. It runs a new file previewer
   action beside `previewFile` that only decodes: no parsing and no type inference, so it is far quicker than an
   audit. It shows each candidate's count and first bad place, with a link to it, and any newly detected candidate.
   The user picks the encoding, then audits once. (Not done.)
   Not planned: detecting or suggesting another encoding during an audit or a load, decoding with several encodings
   during either, and changing the encoding without the user choosing it.

Repos: dpuse-shared (result type, new previewer action), dpuse-tool-file-previewer (routine,
detection, action), dpuse-engine and the file connectors (passing the action and result through), dpuse-app (Check
menu in Compare Encodings).

Done when: a file that is ASCII for its first 64 KB and Windows-1252 later is caught by the check, its count for the
chosen encoding matches the audit's, and lint and tests pass in every repo.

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

1. This file and `WORK_IN_PROGRESS_DATA_VIEWS.md` are tracked in a public repo. (Needs the user's OK.)
2. Lint doesn't fail on warnings: no `--max-warnings 0`, and four rules are 'warn' (`lintCode.ts`). (Needs the user's
   decision.)
3. Two comment labels in `documentQualitySecurity.ts` use an em dash instead of '─'. (Not done.)
4. End-to-end tests are switched off in dpuse-app's CI (TODO in `ci.yml`). (Needs the user's OK.)
5. The github profile repo is public, so the config check reports its ci, codeql and publish workflows as missing.
   Skip them for type 'github'. (Needs the user's OK.)
6. Try Oxlint in dpuse-shared, and move `extractOperationsFromSource` to oxc-parser. (Needs the user's OK.)
7. Run a one-off `stableTypeOrdering` type check in dpuse-shared and dpuse-app. (Needs the user's OK.)
8. Vapor: migrate dpuse-app and build the vue-project demo once Vue 3.6 is stable (3.5.47 is the latest, 3.6 is in beta). (Waiting.)

### K ─ Advanced read options

Agreed 2026-12-04. (Not done.)

The preview toolbar in `SelectItemPanel.vue` is filling up. Settings that Auto almost always gets right move into one
Advanced control on the toolbar, rather than each taking a slot of its own.

1. An Advanced button after Headers, shown only for delimited text, as the value delimiter is. It opens a popover
   panel, not a dialog, so each change re-runs the preview at once, like the other read choices. (Not done.)
2. Move the parser select into it. (Not done.)
3. Add a record delimiter choice: Auto, LF, CR and CRLF (`RecordDelimiterId`). The detected value already shows in the
   data view's details (`DataViewDocument.vue`). (Not done.)
4. Add relaxed quotes, the TODO on `relax_quotes` in `tools/dpuse-tool-adaltas-csv-parser/src/index.ts`. The preview
   and the connectors' full reads take the same choice. (Not done.)
5. When the read choices fold into their popover, the Advanced button folds with them as the last row, so there's
   never a popover inside a popover. (Not done.)
6. A dot on the button when any advanced setting isn't on Auto, so a hidden choice never changes the preview without
   a visible cause. (Not done.)

J dpuse-app item 9 (record separator as a record delimiter, custom value delimiter) would also go here, if agreed.

Repos: dpuse-shared (record delimiter and relaxed quotes in the reading choice config and parse options), the two CSV
parser tools, dpuse-app (button, popover, folding).

### L ─ File manager

Discussed 2026-12-15. (Needs the user's decision.)

Users manage files through any connector that supports it, and copy or move them from one connector to another. Today
only the OPFS connector writes: `createFolder`, `dropFolder`, `dropObject`, `renameNode` and `writeObjectContent`. The
app's only file screen is `AddFilesDialog.vue` (drop zone, progress for each file, cancel, replace, new folder).

Libraries looked at, 2026-12-15. None of them copies between storage backends, and each brings its own look:

- SVAR Vue File Manager 2.6: MIT, ~56 KB gzipped, backend-agnostic, two panes with copy and move. ~590 downloads a week.
- VueFinder 4.9: MIT, ~147 KB gzipped plus chunks (Uppy, CodeMirror, a cropper). Drivers wrap HTTP endpoints. Its UI is
  too far from DPUse's.
- Syncfusion and DevExtreme: paid and far too heavy.

Leaning: build the browser from the app's own components (list rows, `TaskTrail`, menus, `ConfirmDialog`, the
`AddFilesDialog` pieces), with `@viselect/vanilla` for drag-to-select and VueUse for drop and keyboard shortcuts.

1. Screen design: where the file manager lives, one pane or two, and which actions it offers. (Needs the user's
   decision.)
2. Copy and move between connectors in the engine: stream `getReadableStream` from one into `writeObjectContent` on the
   other, with progress, cancelling and name conflicts handled as `AddFilesDialog` does. A move removes the source only
   after the write succeeds. (Not done.)
3. Write actions in other connectors (local files, Dropbox, Google Drive, OneDrive). (Needs the user's OK.)

Repos: dpuse-shared (any new action or option types), dpuse-engine (copy and move), the connectors (write actions),
dpuse-app (screen).

### M ─ Python and R analysis

Discussed 2026-12-15. (Needs the user's decision.)

Let users run their own Python and R analysis on their data, at two levels:

- In the browser, with Pyodide (Python) and webR (R) in WebAssembly. No account and no server, and the data never leaves
  the browser. Packages are limited to those built for WebAssembly, and the item must fit in the browser's memory. Suits
  everyday analysis.
- In a Fly.io Sprite, for any package, including those with native code, and for data too large for the browser. Suits
  advanced users, because it needs a Fly account and sends the data to a server.

Fly.io Sprites ─ a Sprite is a Linux VM that keeps its files between runs, so installed packages stay, and sleeps when
idle. The user brings their own Fly account and token, so the cost is theirs. API: REST at `api.sprites.dev`, bearer
token. The Node SDK (`@fly/sprites`) needs Node 24, so dpuse-api would call the REST API with `fetch`.

- The app can't call the API directly: a CORS preflight to `api.sprites.dev` returned no `Access-Control-Allow-Origin`
  (checked 2026-12-15). Calls go through dpuse-api, which forwards the user's token.
- Flow: upload the records from the browser to the Sprite's filesystem, run Python or R through the exec endpoint,
  download the results and load them as an item. A checkpoint before each run lets the user roll back.
- Restrict each Sprite's network policy to the domains it needs, so a script can't send user data elsewhere.

1. Where the feature lives: a new connector type, or a step in data views. (Needs the user's decision.)
2. Whether to start with Pyodide and webR, and add Sprites later. (Needs the user's decision.)
3. Tell the user, before a Sprite run, that their data will be sent to their Fly account. (Not done.)
4. Where the token lives: in the browser and sent with each request (dpuse-api never holds it, but script in the page
   can read it), or encrypted in dpuse-api (safer from the page, but DPUse holds users' secrets). No connector holds a
   user's own secret today. (Needs the user's decision.)
5. Check Fly's current Sprites pricing and limits before building. (Not done.)

Repos: dpuse-api (Sprites proxy), dpuse-app (Pyodide and webR, connection and screen), dpuse-shared (any new types).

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

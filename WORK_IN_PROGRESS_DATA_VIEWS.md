# Data view workflow ─ smaller open items

Smaller data view items not tracked in [WORK_IN_PROGRESS.md](WORK_IN_PROGRESS.md), which keeps the larger open items,
the decisions and how the workflow works. First consolidated on 2026-11-03, and each item checked against the code on
2026-12-03. Every item needs the user's OK to start.

## Parsing

- Stopping an audit inside an unclosed quote reads on to the end of the file, because a record only ends at a line
  break outside quotes (`constructRecordEndFinder` in dpuse-shared `objectParsing.ts`).
- No options to skip lines or to set the quote or escape character. A custom value delimiter is section J, dpuse-app
  item 9, in WORK_IN_PROGRESS.md.
- Invalid values are listed without the record they came from, so a user can't find them in the file.

## Dates and times

- `2024-01-15T10:30:00`, `15.01.2024` and `Jan 15, 2024` read as text. None is in `inferenceCases.json`.
- Microseconds give the wrong time: `2024-01-15 10:30:00.123456` reads as 10:32:03.456, because the six digits are
  taken as milliseconds.
- Three near-identical date parsers to merge in `temporalInference.ts` (date-time, date and time, each with its own
  part step).

## Numbers

- No cap on the number of digits. A 1M-digit value now reads as text in about 49 ms.

## Headers

- Header labels are changed by type reading: a header 'Yes' becomes 'true' and '007' becomes '7' (`labelColumns` in
  dpuse-engine `dataTypes/index.ts`).
- No header check for a file whose columns are all text, or have no values below the first record. A file of only
  year columns above whole numbers also gets no header.
- Duplicate and blank column names are neither handled nor warned about.
- Changing the header setting replaces the audit with a preview audit without asking first.

## Code and speed

- The column tally reads the browser's locale itself (`settleDecimalSeparator`, `settleDateOrder` in
  `columnTally.ts`) rather than being passed it.
- Import cycles in dpuse-engine `dataTypes`: `index.ts` and the inference modules import each other.
- Date inference always tries its formats from the first, rather than the format that matched last.
- Date-shaped values go through the number check before the date check, with nothing to turn them away first.
- Values sliced from a parsed batch's text, and kept by the audit, may hold the whole batch in memory. Not measured.

## Statistics

- No mean, deviation or quartiles. Histograms are done.
- The null words can be switched on or off for a text column, but the list itself can't be edited.

## Rust preparation

- The column cases in `inferenceCases.json` cover the column rules only. None covers the column profile (ranges,
  frequent values, distinct counts), unit columns, header detection or types a source declares.
- A column of `20260101` and `20260101T101112` becomes text, because the `T` form is not counted as a compact date. It
  has no column case. The Rust port reads it the same way, because it follows the TypeScript value by value, so a fix
  goes into both.
- Big-number handling is decided (under A2 in WORK_IN_PROGRESS.md) and built in the port: a number is an `f64`, or an
  `i64` when it is a whole number too large to be exact.
- `classifyValue`, the column tally, the column profile, `convertValue` and `deriveValue` are ported, and the parser
  tool audits and converts with them through `auditStream` and `convertStream` (A2 item 3 in WORK_IN_PROGRESS.md).
  dpuse-shared 1.0.289 and dpuse-engine 1.0.324 can call `auditStream`, and the four connectors that audit files pass
  `completeStreamAudit`. The tool is released as 1.0.143, and the benchmark shows the Rust audit taking the new path
  and the fastest at 4.74 s. The auditing is profiled, and two fixes, released in the tool as 1.0.144, take about
  0.77 s off it in Node. The load goes through `convertStream` from the tool 1.0.145, dpuse-shared 1.0.290 and
  dpuse-engine 1.0.325, with no differences from the current load over 3,027 loads. The tool 1.0.146 and dpuse-engine
  1.0.326 read whole values straight from the text and fill records straight from the typed values, and the benchmark
  on 2026-12-24 shows Rust the fastest for the audit (3.32 s) and the load (4.07 s). One Rust load stalled at 41% in an
  earlier attempt and is not explained (A2 item 3 in WORK_IN_PROGRESS.md). Comparing the audit's columns with another
  parser's in the app is next. The profile has no committed test until the column cases hold profile figures.

## Screens

- The warning focus outline in `ErrorNotice.vue` is amber on amber, about 2:1, where the app's rule is the neutral
  `--focus-ring`. The text style of warnings in alerts and banners is not yet checked.
- Casing sweep: about 6 `title` values in sentence case and 22 other values in Title Case across the TEXT JSON files.
- Accessibility: the table's column resize handle has no name and no keyboard support (`TableHeaderCell.vue`), nor
  does the sort grip (`Pill.vue`). The key marks and the pane splitter are done.
- Add the agreed table rules (alignment, tints, column sizing) to `dpuse-app/CLAUDE.md`.

## Store

- Dexie: whole numbers beyond ±2^53 should be held as a `BigInt` with an order-preserving string key for sorting and
  filtering, and each column's form saved with the table, as SQLite and DuckDB do. Today it stores bigints as plain
  values and infers column types from the first records. Large-number rules for every store: whole numbers within
  int64 are exact numbers, beyond int64 they are read as text (codes), and decimals are doubles.

## You do this

- Check the fitted column widths, and the preview status text at narrow widths, in Spanish too.

## Accepted for now

- Two tabs saving the same data view: the last Save wins, with no warning.

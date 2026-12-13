# R12-FLICK: Discover stays still on slow queries; add field no longer re-runs the search

SQL impact: new query `buildColumnsByRowIdQuery` (add column only). The grid, histogram and field queries are unchanged.

## Findings (Playwright, every `/api/ds/query` delayed 3 s, `tests/features/r12-flick.spec.ts`)
A page-side MutationObserver watched for: grid remount / missing / empty body, histogram remount, sidebar remount or shrink, "Running query" text, spinner/skeleton, row-count caption missing, scroll reset, column width change.

| Interaction | Queries fired (refId) | Mounted-state result |
|---|---|---|
| Add field (before) | `logs` (full grid query, 200 rows) | nothing unmounted or emptied (R12-STABLE holds); pane dims 70% |
| Add field (after) | `cols` only (new column by row id) | same, and no search re-run |
| Remove / reorder field (before) | `logs` | same as add |
| Remove / reorder field (after) | none | nothing |
| Sort (header menu) | `logs` | nothing unmounted/emptied, old order stays until data; sorted column widens ~14px (arrow), neighbours stay |
| Filter (+/- from popover) | `logs` (windowed search may issue it twice: narrow window, then widened), `vol` | nothing unmounted/emptied; histogram bars stay |
| Query submit | `logs`, `vol` | same as filter |

So the unmount/empty-grid flicker was already gone with R12-STABLE. What remained visible on every click was the pane-wide dim: `tablePane` went to 70% opacity within 120 ms and back on arrival, a pulse on every click (and on fast queries too). On a billion-row table the extra full grid re-run on add field made it last seconds.

## CHANGELOG
- Adding a column in Discover no longer re-runs the search: only the new column is read, for the rows already loaded, by row id (`_part` + `_part_offset`). Removing or reordering columns runs no query. Raw SQL, tables without row ids, Distributed tables, the Document column, more than 1000 loaded rows, or a row moved by a background merge fall back to the full query.
- The "refreshing" dim of the results pane starts after 400 ms, so fast re-runs do not pulse the grid and histogram.

## Decision
- `LogsExplorer` keeps `loadedRef` (inputs of the query that produced the rows + the column ids they carry). The fetch effect calls `tryAddColumns()` first; it returns null unless search, filters, sort, raw SQL, limit, time range and config are unchanged, and then the full `fetchLogs` runs as before.
- Merge is verified: the lookup also returns row id + time alias; a missing row or different time (part merged in between) discards the merge and re-runs the full query. Open detail row is re-pointed by content key, page/scroll untouched (no `setCurrentPage(0)`).
- Load-more chunks only carry the current columns, so `colIds` is intersected after each chunk.

## Measurements (perf_logs_50m, 200 newest rows, adding SpanId, system.query_log)
| | read_rows | read_bytes | duration |
|---|---|---|---|
| before: grid query re-run (full 7 days) | 50,033,344 | 764.55 MiB | 110 ms |
| after: by `_part`/`_part_offset` (1 part) | 33,344 | 812 KiB | 8 ms |
Note: the plugin's windowed newest-first search reads less than the unwindowed query measured here on a time-ordered table, but still orders/reads the whole grid projection; the by-id lookup is bounded by the granules of the 200 rows regardless of table size.

## TESTING
- jest: `src/data/__tests__/columnMerge.test.ts` (query shape, fallbacks, merge/mismatch).
- e2e (run on :3062, delayed responses): `tests/features/r12-flick.spec.ts` (add field: only `cols` query, no remount/empty; sort; filter), plus `r12-stable.spec.ts` and `parity-grid.spec.ts` (12 of 13 pass; `surrounding documents: highlighted anchor` fails on the anchor vs neighbour background comparison, not touched by this change).

## Deferred
- Sorted-column header widens ~14px when the sort arrow appears (LogsTable header; parity-grid area).
- Histogram's own dim/overlay while `vol` runs (r12-hist works there).
- Lint: `LogsExplorer.tsx` ~701 set-state-in-effect error is from the base commit (fixed on feat/batch-18).

# R11-FILTERS

SQL impact: filters on integer columns (Int*/UInt*, Nullable/LowCardinality, Map(.., Int) values, declared JSON ints) never compare a decimal string to the column.

## CHANGELOG
- Filter builder: an integer field rejects decimal, negative-for-unsigned, out-of-range and non-numeric values (is / is not / is one of / ranges) with an inline error; the Add/Update button stays disabled.
- Filters on integer fields from URL, saved state or KQL no longer fail the query: a decimal compiles to `toFloat64(col) IN (1.5)`, a non-number matches nothing, decimal range bounds compare as Float64.
- The "Still running" chip moved to the left, sits under toolbar menus and ignores clicks (only its Cancel button is clickable), so it can no longer block Refresh.

## Decision
- Root cause 5: value strings were always quoted and compared directly (`col = '1.5'`), which ClickHouse cannot parse for Int columns. ResolvedField now carries `integer` (from FieldModel.rawType).
- Root cause 6: chip was absolutely positioned at the right under the toolbar with z-index 3, covering Refresh's interval menu.
- Refresh while slow already aborts and restarts the run (LogsExplorer fetchLogs aborts the previous controller).
- Field-sidebar/doc-table +/- and Lens filters compile through the same buildFilterClause / KQL paths, so the compile guard covers them; no UI validation needed there (values come from data).

## TESTING
- disc-filter-02 (integer rejects decimal), shared-perf-01 (chip vs Refresh): not run (coordinator).

## Deferred
- Config-mapped columns without discovered fields have no type info, so no guard there.

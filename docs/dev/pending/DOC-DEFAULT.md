# DOC-DEFAULT: Document column on by default, in the field list, Expand row without a query

SQL impact: the default grid query is now `SELECT *, <core aliases>, <row id aliases> ...` (Document shown). Expand row issues no query while the rows were loaded that way.

## CHANGELOG
- Discover: the Document column is on by default, as the last column after Time, Level, Service, Message (and any pinned columns). Adding fields keeps it (new fields are placed before it); remove it from the header menu or the field list. A link / saved search whose columns omit Document shows none; the default layout adds no `cols` to the URL.
- Field list: "Document" entry at the top of Selected fields while shown, top of Available fields otherwise, with "Add Document as column" / "Remove Document column" buttons. Header menu "Add Document column" stays (offered only when absent).
- Expand row: a row loaded with `*` opens the detail drawer instantly from the loaded data (no row-id lookup, no page fetch). Rows without full columns (Document removed, then reloaded) use the existing lookups.
- CSV export and "Add to dashboard" table ignore the virtual Document column.

## Decision
- `defaultGridColumns(config)` = `defaultColumns(config)` + `DOCUMENT_COLUMN`; used only for `effectiveColumns` in LogsExplorer. `defaultColumns` is unchanged (context view, single document, Lens hand-off keep their narrow columns). Empty `queryState.columns` still means "defaults", so tabs / reset / URL without `cols` get Document. A URL `cols` equal to the default layout (`isDefaultGridLayout`: same ids in order, no widths) is not written, which keeps links short; any other list (incl. defaults without Document) is written, so removal persists and is never re-added.
- ADD_COLUMN inserts before a trailing Document (Document stays last unless the user moved it; a drop target still wins).
- Full rows are tracked by identity (`src/data/documentRow.ts`, WeakSet marked when the list / load-more chunk is fetched with Document, and kept across column merges). `fullRowFromGrid` removes the grid-only aliases (`__timestamp` unless it is the converted time, `__body/__severity/__serviceName/__traceId`, row id aliases) so the drawer sees the same keys as a hydrated 'full' row; Map / JSON columns come from the same `*`. Raw SQL is unchanged.
- Compare still uses hydratePage. Single-document view / surrounding docs unchanged (own queries; not reused, deferred).
- Lazy materialization: applies while LIMIT <= `query_plan_max_limit_for_lazy_materialization` (10000). Initial fetch is 200, load-more chunks max(needed - loaded, 200), "Load all" is offered up to 5,000 documents, page sizes up to 500: all below.

## Measurements (perf_logs_50m, 200 rows, ORDER BY __timestamp DESC, 5 runs avg, system.query_log)
| window | query | ms | rows read | bytes | memory |
|---|---|---|---|---|---|
| full 7 days | before (aliases) | 104 (92-146) | 50.03M | 764 MiB | 2.6 MiB |
| full 7 days | after (`*` + aliases) | 110 (101-119) | 50.03M | 768 MiB | 18.6 MiB |
| last hour | before | 13 (6-35) | 10.52M | 84 MiB | 0.5 MiB |
| last hour | after | 14 (11-18) | 0.64M | 12 MiB | 20 MiB |

Expand row before: 1 query (`detail-row`, by `_part` + `_part_offset`): 8 ms, 8192 rows, 0.8 MiB here; fallback timestamp lookup 87 ms, 163,840 rows, 35 MiB (this is what is slow on the user's billion-row table when the id lookup misses or the table has no part ids). After: 0 queries.

## TESTING
- jest: `src/pages/__tests__/doc_default.test.ts` (default layout, reducer placement, removal, full-row shape); full suite green.
- e2e (:3071): `doc-default.spec.ts` (5 passed); updated `rowid-lookup`, `r12-docfield`, `r11-rows` (open with `cols` = defaults without Document via `NO_DOCUMENT_COLS` in `tests/pages/LogsPage.ts`), `parity-grid` header menu list. Also run: r12-flick, r12-stable, parity-dashboards. parity-grid "surrounding documents" failed once (anchor background colour compare) and passed on rerun.

## Deferred
- Single-document view and surrounding documents do not reuse the loaded row.
- A saved search stored before this change with the four explicit default columns keeps showing no Document.
- Rows loaded without Document are not upgraded when Document is added later (the add re-runs the grid query).

# R12-DOCFIELD: Document column in the Discover grid

SQL impact: while the Document column is selected, the grid projection becomes `SELECT *, <core aliases>, <extra columns>` instead of the aliased list only. No other query changes.

## CHANGELOG
- Discover: new "Document" column (Kibana's Document / _source column). Header menu "Add Document column" adds it; it shows every non-empty field of the row as `field:` badge plus value, objects/maps as JSON, long values cut at 200 chars, search matches highlighted, internal `__` aliases hidden. It is removable and survives URL/storage round trips (sanitizeColumns treats it as a trusted virtual column).
- A data view with no mapped columns shows the Document column instead of the old "Summary" column.

## Decision
- Virtual column id `__document`, `sqlExpr: ''`, `isCore: false` (removable). Not sortable, not filterable. Expand popover / Copy column use the uncut `key: value` text (`summarizeRow`).
- Query: `*` is added only while the column is selected, so the default grid query is unchanged.
- Row height follows the existing "body lines" display option (truncation), no new option.

## Latency (ClickHouse 26.3, local docker, LIMIT 100, ORDER BY Timestamp DESC, 5 runs each, from system.query_log)
Doc = `SELECT *, 4 aliases`, Sel = the 4 aliased columns only. Time in ms avg (min-max).

No search filter (time range only):

| table | Doc | Sel |
|---|---|---|
| perf_logs_1m | 36 (12-123, first run cold) | 7 (6-7) |
| perf_logs_10m | 32 (27-49) | 23 (23-24) |
| perf_logs_50m | 103 (89-148) | 86 (82-92) |

With `Body ILIKE '%timeout%'`:

| table | Doc | Sel |
|---|---|---|
| perf_logs_1m | 25 (23-27) | 19 (19-21) |
| perf_logs_10m | 109 (93-125) | 116 (89-146) |
| perf_logs_50m | 401 (349-459) | 367 (340-439) |

Read bytes are essentially equal (e.g. 50m: 768 MiB vs 764 MiB); the extra cost is the LIMIT-row materialisation of the Map/JSON columns plus a few MB of memory (20-70 MiB vs under 2 MiB). Overhead is roughly 5-20 ms at 100 rows, within noise on the filtered queries. Document column is safe to offer on large tables; payload to the browser grows with the row width (Maps, Payload JSON).

## TESTING
- jest: LogsTable.grid, sanitizeColumns, build_logs_query updated.
- e2e `tests/features/r12-docfield.spec.ts`: see run result in the final report.

## Deferred
- Per-field highlight of the searched field only (all fields are matched now).
- Making Document the default column set (Kibana does when no columns are selected); here it is opt-in via the menu except for data views without mapped columns.

## Scaling (perf_logs_50m, 11.4 GiB uncompressed / 1.55 GiB compressed, measured with clickhouse-client, system.query_log)
`EXPLAIN PLAN` of `SELECT *, aliases ... ORDER BY Timestamp DESC LIMIT 100` shows `JoinLazyColumnsStep` + `LazilyReadFromMergeTree`: ClickHouse (26.3, `query_plan_optimize_lazy_materialization=1`, applies while LIMIT <= `query_plan_max_limit_for_lazy_materialization` = 10000) reads only the sort/filter columns for the whole range, then the remaining columns just for the LIMITed rows' granules. So `*` does NOT read every column over the time range (that would be 11.4 GiB; measured 768 MiB, same as the selected-columns query).

| window on 50m, LIMIT 100 | Doc ms / rows read / bytes / mem | Sel ms / rows read / bytes / mem |
|---|---|---|
| full 7 days | 103 / 50.0M / 768 MiB / 22 MiB | 86 / 50.0M / 764 MiB / 1.8 MiB |
| last day | 41 / 21.5M / 223 MiB / 23 MiB | 18 / 7.2M / 110 MiB / 0.5 MiB |
| last hour | 24 / 17.1M / 138 MiB / 21 MiB | 7 / 0.66M / 8.7 MiB / 0.3 MiB |

Caveat for billion-row tables: on narrow windows the Document query reads more rows/bytes than the narrow query (the lazy second stage fetches granules of the 100 winners, which are spread across parts because the sort key starts with ServiceName), i.e. a cost that grows with the number of parts/granules touched, not with the window size. Absolute cost stayed 20-100 ms here. Guard: the grid page size must stay <= 10000 for lazy materialization (the page sizes in the UI are far below). Not measured on billion rows; the Document column is opt-in so the default query is unaffected.

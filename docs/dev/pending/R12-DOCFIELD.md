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

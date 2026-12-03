# R11-ROWS (Discover items 1 and 11)

SQL impact: none (the point lookup `buildLogDetailQuery` is unchanged).

## CHANGELOG
- Discover: the document panel shows the grid's values immediately and fills in the rest of the row as it loads (skeleton rows and a "Loading remaining fields…" status) instead of a blocking spinner.
- Discover: the expand-row (and compare) column is pinned at the left of the grid, so the Expand button is never scrolled out of view or covered, at any width.

## Decision
- Root cause of item 1: the single-row query (`hydrateRow`, `SELECT * ... LIMIT 1` over a 1 ms window plus equality on body/severity/service, plus the coarse partition prune) is already cheap server-side on perf_logs_50m (ORDER BY ServiceName, TimestampTime, Timestamp): with the prune ~8k-240k rows read, 13-22 ms server time, versus 1.7M-9.5M rows read without it. The perceived slowness was the panel body blocking on a spinner until the full row (and field discovery) landed, and, on a miss, the fallback `hydratePage` (`SELECT * ORDER BY ... LIMIT page OFFSET` = full scan, 50M rows, 1 GB read, ~280 ms vs ~190 ms narrow). So the fix is progressive display rather than a new query.
- `blocked` now only waits for field discovery; `partial` (row not yet hydrated, no error) renders the narrow row plus the pending marker.
- Item 11: leading cells use `position: sticky; left` with an opaque fill (also under hover/selected tints), z-index above cells and below popovers.

## TESTING
- jest: LogDetailDrawer (pending skeleton), LogsTable.clickExpand (pinned cell).
- e2e `tests/features/r11-rows.spec.ts` (narrow 640px width + scrolled grid; pending state with gated detail-row query) and disc-doc-01: 6 passed on port 3041.

## Deferred
- Splitting the full row into scalar columns first and Map/JSON columns second (needs per-column type plumbing); not needed now that the grid values show at once.
- Tables whose time column has no detected prune column still scan the service's Timestamp column for the point lookup (1.7M rows on 50M); fixing needs a per-view prune override.

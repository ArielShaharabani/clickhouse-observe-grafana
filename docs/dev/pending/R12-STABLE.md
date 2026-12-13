# R12-STABLE: keep Discover mounted while loading

SQL impact: none.

## Root cause
`LogsExplorer` rendered a full-pane overlay (`loadingOverlay`: 80% opaque canvas + xl spinner + "Running query…") over the histogram AND the grid whenever `loading && rows.length > 0`. Every list re-run (add/remove column, sort, filter, time range, query, refresh) therefore blanked the whole results pane for the length of the query. The histogram's `hasRows` also dropped to false during `loading`, and its own overlay carried a spinner.

## Interactions, before / after
| Interaction | Before | After |
|---|---|---|
| Add / remove / reorder column | list re-run: whole pane covered by spinner overlay | rows stay, grid pane dims to 70%, thin QueryProgress bar |
| Sort | same | same as above |
| Time range / query / filter | same (plus histogram empty-state could flip while loading) | rows + bars stay until new data arrives |
| Histogram interval / breakdown | bars dimmed + spinner | bars dimmed lightly, no spinner |
| Auto-refresh | full overlay every tick | dim only |
| Open/close doc detail, tabs | no list refetch; not affected | unchanged |
| First load / data view switch | blocking "Running query…" placeholder | unchanged (nothing to keep) |

## CHANGELOG
- Discover no longer flashes a full-screen spinner when a field is added or the sort, query or time range changes: the grid and histogram stay on screen, dimmed, under the thin progress bar.

## Decision
Stale-while-revalidate: previous rows are kept until replacement rows arrive; blocking placeholder only for empty first loads (`showBlockingPlaceholder`). No change to when queries run (a column change still re-runs the grid projection).

## Deferred
Skipping the refetch when a newly added column is already in the loaded rows (the grid projection only selects displayed columns, so the data is not present). Browser reproduction was not run; cause found by code reading.

## TESTING
- jest: `src/pages/__tests__/view_data.test.ts`
- e2e: `tests/features/r12-stable.spec.ts` (grid row and histogram stay connected, no "Running query" text appears), not run.

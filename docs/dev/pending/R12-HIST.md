# R12-HIST: histogram follows a brush immediately on slow tables

SQL impact: none.

## Root cause
`VolumeHistogram` (R12-BRUSH) freezes `{timeRange, bucketMs}` per `data` array and keeps the old
chart until the refetch returns. On a billion-row table the `vol` query takes seconds to minutes,
so after a brush the time picker and grid update but the chart still shows the old full-scale
bars and axis, only with the selection marked: "stuck". Small tables answer in ms, hiding it.
Evidence: with `/api/ds/query` `vol` requests delayed 6 s (Playwright route), the old build's
axis stayed at `data-domain-from` = old start for the whole delay (spec fails on it).
Vol restarts: exactly 1 `vol` request starts after one brush (no abort/restart from field
discovery or config changes; the reconcile effect only runs once at mount and only when SQL differs).
The timeout path already clears `volumeData` and shows the budget message (no stale bars).

## CHANGELOG
- Discover histogram: after a brush, bar click or range change the chart immediately shows the new range (axis, ticks, loading dim) with no old bars; the new buckets replace it when the query returns, even on very large tables.

## Decision
- `VolumeHistogram`: `stale = loading && isRangeChange(frame range, live range)` (an edge moved by >10% of the span; auto-refresh slides do not count). While stale, the live range/bucket width are used, bars are empty, ticks come from the domain. `data-testid="histogram-bar"` added to each bar group.

## Measurements (spec, vol delayed 6 s)
| | vol requests after a brush | axis during the wait |
|---|---|---|
| before | 1 | old range, old bars |
| after | 1 | new range, no bars, loading overlay |

## TESTING
jest: VolumeHistogram.slow.test.tsx (new), parityHistogram.test.tsx (updated expectation).
e2e on :3061: r12-hist-slow (new; fails on old build), r12-brush, parity-histogram: 14 passed.
Lint has 1 pre-existing error (LogsExplorer.tsx:700 set-state-in-effect), not from this change.

## Deferred
- Histogram query cost itself (billion rows) is unchanged.

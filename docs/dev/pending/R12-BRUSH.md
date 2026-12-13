# R12-BRUSH: histogram zoom fills the chart

SQL impact: none (the volume query and bucket interval are unchanged).

## Root cause
After a brush or bar click the time picker, URL and auto interval already updated and the volume
was refetched, but the chart's x axis was the span of the returned bars (bucket-aligned), not the
queried range: a brush of 04:54-14:42 drew 04:50-14:50 with grey partial edge bars and ticks that
did not start at the range ends, so the selection never visibly "expanded to the range" as in
Kibana. Also, while the refetch was in flight the new `bucketMs` was applied to the old bars
(ticks/partial bands computed from mixed old data and new interval).

## CHANGELOG
- Discover histogram: after a brush or a bar click the x axis is exactly the new time range (edge buckets clipped to it, like Kibana), re-bucketed for the new range.
- The histogram keeps the previous chart (bars, axis, interval) until the new data arrives, then switches range and bars together.

## Decision
- Fixed-width buckets are laid out by time on a domain `[from, to]` (`histogramDomain`, `domainSpan`, `pctToTime`, `barIndexAtTime` in `_histogramInterval.ts`); week/month/year buckets keep one slot per bar.
- Brush, click and hover map pixels through the domain; `brushRange` takes an optional domain.
- `VolumeHistogram` freezes `{timeRange, bucketMs}` per `data` array (frame), so loading never mixes old bars with the new range.
- A bucket starting exactly at the range end (inclusive end row) is counted but outside the domain, so it no longer draws a partial band (parity-histogram spec updated).
- x axis exposes `data-domain-from`/`data-domain-to` (ms) for tests; no accessible-name changes.

## TESTING
| Check | Result |
|---|---|
| jest `src/components` (38 suites, 337 tests; typecheck, lint 0 errors, build green) | pass |
| e2e `tests/features/r12-brush.spec.ts`, `parity-histogram.spec.ts` | not run (coordinator) |

## Deferred
- Ticks are round times inside the range (as Kibana), not labels at the exact range ends.

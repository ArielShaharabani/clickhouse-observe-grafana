# R11-FIELDSTATS (user item 9: Field statistics tab)

SQL impact: the numeric summary no longer computes 10 equal-width buckets (`bk`); it adds avg, 1st / 99th
percentile and an all-integers flag. A second query per page (numeric fields with values only) counts rows per
bar exactly (`sumMap` of a slot index). For "Scan full range" and the per-field accurate run, `histogramIf(20)` is
replaced by avgIf / quantileIf(0.01, 0.99) / a fractional-values count, plus the same second pass (scan budget).
Non-finite values (inf / nan) no longer enter min / max.

## CHANGELOG
- Field statistics: numeric distribution is a proper histogram: nice bar edges (1 / 2 / 2.5 / 5 x 10^k, about 6-15
  bars), integer fields get integer bars (one per value for small ranges), a long tail is clipped at the 99th / 1st
  percentile into an open-ended "< x" / ">= y" bar, exact counts, count axis, value ticks, a tooltip per bar,
  and a single value / no values say so instead of drawing one bar.
- Field statistics: numeric summary shows the average next to min / median / max.
- Field statistics: per-field "Accurate distribution" in the expanded row re-runs only that field over every
  document of the time range (budgeted scan, progress, Cancel, "Back to sample"); the row says "Sampled: N
  documents" or "Accurate: Scanned N records..." and gets an "all docs" tag.

## Decision
- Bars are counted exactly by a second query planned from the summary, instead of rebinning ClickHouse
  `histogram()`: measured on CH 26.3 it merges 4 distinct integers (5..17) into 4 wide bins, so integer fields
  could not be drawn correctly. Cost: one extra small query per page that has numeric fields; failure leaves the
  summary intact ("Distribution unavailable").
- "Accurate" reuses the budgeted full-range scan with a single target, so a huge range may be partial (labelled).
- Field popover scan distribution now draws the same bars (no "approximate" suffix: counts are exact).

## TESTING
| Spec | Status |
| tests/features/r11-fieldstats.spec.ts (integer bars + axes + average; accurate / back to sample) | run on port 3045 |
| tests/features/disc-fieldstats-01.spec.ts | run on port 3045 |

## Deferred
- The field popover's own numeric distribution (sampled) still uses its 10 equal-width buckets query.
- Global "Scan full range" does not show per-field Cancel (it has its own toggle).

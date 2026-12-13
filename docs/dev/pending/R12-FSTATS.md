# R12-FSTATS: field statistics sample spans the time range

SQL impact: the field popover (Top values, Distribution), the Field Statistics tab and its bars query no longer read
`ORDER BY time DESC LIMIT 5000`; they read ~5,000 rows spread over the whole range (see Decision). The KQL
autocomplete sample (500 newest rows) is unchanged. Two extra metadata queries per request (EXPLAIN ESTIMATE, and a
cached `system.tables.sampling_key` lookup).

## CHANGELOG
- Field popover and Field statistics tab: the 5,000-record sample now covers the whole time range instead of the newest rows (a 7-day range on a big table used to show only the last seconds).
- Footer says how it was computed: "Calculated from 5,000 sample records across the time range."
- Date fields: count and earliest / latest are exact over all matching records ("Calculated from N records."), no sampling.
- High-cardinality hint when most sampled values are unique (top values of a sample are not meaningful); "Scan full range" stays the exact path.
- Tables with a sampling key (SAMPLE BY) use native `SAMPLE <fraction>`.

## Decision
- Plan per request (`src/sql/samplePlan.ts`): EXPLAIN ESTIMATE rows <= 5,000 -> newest rows (exact when fewer than the cap, same as before); else sampling key -> `SAMPLE f` with f = 0.8 x 5000 / estimate (row-count `SAMPLE n` was not used: it picks n rows before the WHERE, so a time filter leaves far fewer); else time slices; no estimate -> slices; no time field -> `LIMIT n`.
- Slices: 10 equal slices of [$__fromTime, $__toTime], newest 500 of each, `UNION ALL` of per-slice subqueries (bounds are constant expressions of the macros, also applied to the partition-prune column so each slice reads only its parts). `LIMIT 500 BY slice` was measured and rejected (full sort of the range: 3-8 s, up to 2.7 GiB on 10M-50M rows, OOM on a Map key at 50M).
- One plan is shared by the top-values, numeric stats, batch and bars queries of a request, so a summary and its bars describe the same rows (native SAMPLE has no ORDER BY / rand, so it is deterministic).
- Known limit: within a slice the newest rows are taken, so a burst at the end of a slice is over-weighted (skew table below: error 18.5% vs 13.0% true; newest-5000 said 95%).
- Native SAMPLE is accurate (13.2% vs 13.0%) but measured no cheaper than slices when the sampling key is not the leading sort-key column, and 2x slower with a wide column (Body at 50M: 422 ms / 2.4 GiB read vs 249 ms / 1.0 GiB). Kept because requested; tables whose key leads the sort order benefit most. Switch is `decideSamplePlan` in one place.
- Date fields: one aggregate (count, uniq, min, max) under the stats scan budget; on a time-limit miss the popover falls back to the sample, the tab keeps the sampled value.
- High-cardinality: `total >= 100 && distinct >= 50% of total && top values < 20% of total`. `ndistinct` comes from `count() OVER ()` before the LIMIT (no extra query).
- Footer for slices / native always says "sample ... across the time range" (even if a skewed range fills fewer than 5,000 rows).

## Measurements (ClickHouse local, warm = 3rd run, Timestamp range = whole table, TimestampTime prune predicate)
Query = production top-values shape. old = newest 5,000; new = 10 slices x 500; full = exact GROUP BY.

| table | field | old ms | new ms | full ms | old read MB | new read MB | old mem MB | new mem MB |
|---|---|---|---|---|---|---|---|---|
| 1m | SeverityText | 12 | 41 | 11 | 20 | 32 | 2.3 | 7.5 |
| 1m | Map key | 14 | 44 | 42 | 22 | 46 | 2.3 | 7.6 |
| 1m | Body | 13 | 48 | 52 | 21 | 41 | 2.4 | 7.4 |
| 10m | SeverityText | 42 | 92 | 36 | 200 | 200 | 9 | 12.5 |
| 10m | Map key | 39 | 100 | 274 | 202 | 217 | 17 | 12.5 |
| 10m | Body | 42 | 86 | 397 | 201 | 210 | 17 | 12.4 |
| 50m | SeverityText | 161 | 189 | 93 | 1000 | 1011 | 81 | 13 |
| 50m | Map key | 151 | 208 | 1269 | 1002 | 1024 | 81 | 13 |
| 50m | Body | 147 | 206 | 1951 | 1001 | 1019 | 81 | 13 |

Cost: +30-60 ms on 1m-10m, +40-60 ms (about 1.3x) at 50M; read volume unchanged at 10M+; memory lower. Per-field batch cost scales the same way.

Native SAMPLE on `tmp_r12_fstats_samp50` (50M rows, SAMPLE BY intHash32(rid), key not leading): SeverityText newest 177 ms / sliced 228 / native 188; Body newest 206 / sliced 249 / native 422 (2.4 GiB read).

## Accuracy on a skewed table (`tmp_r12_fstats_skew`, 3M rows, 7 days; last 6 h is an incident: 95% error)
| SeverityText | full | newest 5,000 (old) | 10 slices (new) | native SAMPLE |
|---|---|---|---|---|
| info | 67.7% | 5.0% | 63.5% | 67.4% |
| warn | 19.3% | 0% | 18.0% | 19.4% |
| error | 13.0% | 95.0% | 18.5% | 13.2% |

## TESTING
| item | status |
|---|---|
| jest: sample_plan.test.ts (builders, plan decision, high-card, sampling-key cache) | passing |
| e2e r12-fstats.spec.ts (4 tests) + disc-sidebar-02, disc-fieldstats-01 (expected numbers updated to the spread sample), r5-sampling, r11-fieldstats, r11-fieldsperf, parity-fields | passing on :3063 |

## Deferred
- KQL autocomplete (500 newest rows) not changed (other agent's area).
- Finer slices / within-slice spread to cut the end-of-slice bias.
- `PREWHERE` / sampling-key-aware layout to make native SAMPLE cheaper on wide columns.

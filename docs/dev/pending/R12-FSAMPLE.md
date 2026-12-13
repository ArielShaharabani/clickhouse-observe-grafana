# R12-FSAMPLE: field-stats popover sample size vs performance (report only, no behaviour change)

## What the plugin does today
- Sidebar popover (Top values): `FieldStatsPopover.tsx` -> `STATS_SAMPLE_SIZE = 5000` -> `fetchFieldValuesWithTotal` (`src/sql/kql/_values.ts`) -> `buildFieldTopValuesQuery` (`src/sql/queryBuilder.ts`).
  SQL shape: `WITH sample AS (SELECT toString(<expr>) value FROM t WHERE <page filters + time> ORDER BY <time> DESC LIMIT 5000) SELECT value, count(), sum(count()) OVER () total FROM sample WHERE notEmpty(value) ... GROUP BY value ORDER BY count DESC LIMIT 10`.
  Percentages are of the sample (`total` = sampled rows incl. empty values).
- Field Statistics tab: `buildFieldStatsBatchQuery` (`src/sql/fieldStats.ts`), same 5000 newest rows, one pass per batch of fields; same constant.
- KQL value autocomplete shares the cache but uses `DEFAULT_SAMPLE_SIZE = 500` (`_values.ts`).
- "Scan full range" button (R5-SAMPLING, `fetchFieldStatsFullScan`, `fullScan.ts`): full time range, budget 10 s / 20M rows, topK/uniq/quantile approximations.
- Caption: "Calculated from 5,000 sample records." only when the cap is hit.

## What Kibana does
- Kibana 9.5 Discover sidebar: field list and "available fields" come from the loaded documents (`discover:sampleSize`, default 500). The field popover's Top values is NOT computed from those 500: the hands-on capture in `docs/spec/10-discover.md` (DISC-SIDEBAR-02) shows `sampler(shard_size: 5000)` + `terms(size 10)` and the footer "Calculated from 5,000 sample records." So our 5,000 already equals Kibana's popover sample. The 500 figure is the loaded-docs sample (our KQL autocomplete default, and Kibana's grid page).
- Kibana's Field statistics tab (Data Visualizer) uses an adaptive random sampler (default shard size 5,000, can go to "no sampling"), not the newest rows.
- Kibana was not started for this report (the spec captured the exact requests earlier; no need to spend memory).
- Difference worth noting: Kibana's sampler takes the top-scoring/first docs per shard (effectively arbitrary), ours takes the NEWEST rows. Newest-N is deterministic and cheap but is time-biased (a burst in the last minutes dominates a small sample).

## Measurements (ClickHouse local, warm = 3rd run, perf_logs_*, full table, no time filter, query_log `query_duration_ms`)
Query = the production shape above, LIMIT = sample size; "full" = no LIMIT, plain GROUP BY.
Latency ms (peak memory in brackets for the heavier ones).

| table | field | 500 | 5k | 50k | 500k | full |
|---|---|---|---|---|---|---|
| 1m | SeverityText (LC) | 8 | 10 | 41 | 50 | 7 |
| 1m | LogAttributes['http.method'] (Map) | 9 | 12 | 79 | 185 | 37 |
| 1m | Body (high card) | 12 | 15 | 33 | 119 | 86 |
| 10m | SeverityText | 30 | 31 | 52 | 126 | 15 |
| 10m | Map key | 32 | 29 | 386 (579 MiB) | 694 (827 MiB) | 277 |
| 10m | Body | 32 | 45 | 197 | 235 | 495 (486 MiB) |
| 50m | SeverityText | 120 | 116 | 112 | 368 | 79 |
| 50m | Map key | 112 | 115 | 1487 (734 MiB) | 2749 (2.7 GiB) | 1242 |
| 50m | Body | 89 | 154 | 698 | 930 | 2460 (1.2 GiB) |

Findings:
- 500 and 5,000 are effectively the same cost: 5k is ~0-60 ms slower and 2-40 MiB (vs <2 MiB). At 50M rows both are ~0.1-0.15 s. Cost is dominated by locating the newest rows (read_rows reports the whole table, but the ORDER BY LIMIT is pruned cheaply), not by sample size.
- The knee is between 5k and 50k, and only for wide/Map/String columns (value materialisation + sort): 50k on a Map key at 50M rows is 1.5 s / 734 MiB, 500k is 2.7 s / 2.7 GiB. Low-cardinality real columns stay <0.4 s even at 500k.
- A top-N ORDER BY LIMIT sample is NOT cheaper than a full GROUP BY for low-cardinality columns (SeverityText 50m: full 79 ms vs 5k 116 ms), because the sort-by-time cannot use the table sort key (ServiceName, TimestampTime, Timestamp). High-cardinality columns are the opposite (Body full 2.5 s).
- Multi-field batch (Field Statistics tab) multiplies the per-field cost roughly linearly in materialised columns; stay at 5k there.

## Accuracy of top values (10m, newest-N vs full count; synthetic stationary data, so this is the best case)
| field | full | 500 | 5k | 50k |
|---|---|---|---|---|
| SeverityText info/warn/debug/error % | 69.98/15.00/10.00/5.02 | 69.2/13.4/11.6/5.8 | 69.66/15.08/10.56/4.70 | 69.98/15.2/9.91/4.9 |
| http.status_code 200/500 % | 95/5 | 94.2/5.8 | 95.3/4.7 | 95.1/4.9 |
| ServiceName (5 x 20%) | same set | same | same | same |
| user.id (100k distinct) top5 | 0.00% each | 0.2% each (arbitrary ties) | 0.04-0.06% | 0.01% |
| duration_ms (2k distinct) | 0.05% each | 0.6% (12x too high) | 0.16-0.22% (~4x) | 0.08% |

- Low-cardinality fields: 500 gives percentages within ~1.5 points and the right ranking for dominant values; 5k within ~0.7 point; 50k within 0.2.
- High-cardinality fields: top-5 is meaningless at any sample (every value is a near-tie); a sample only inflates the percentages (500: 12x, 5k: 4x). The honest signal there is the distinct count / "high cardinality" hint, not top values.
- Caveat: real logs are non-stationary (deploys, incidents); newest-N of a small sample over-represents the last seconds. Observed here only in theory (the fixture is uniform in time).

## Recommendation
Keep 5,000 for the popover and Field Statistics tab (parity with Kibana's sampler, within ~0.7 pt on categorical fields, ~100-150 ms at 50M rows, <5-40 MiB). Do not lower to 500 (saves nothing measurable, loses accuracy); do not raise the default (50k costs 10x+ and 0.7 GiB on Map/String fields at 50M rows).

## Options (user picks)
1. Status quo (5,000) + keep "Scan full range" as the exact path. Zero work. (Recommended.)
2. Adaptive: 5,000 first; when the total matched rows are small (<= ~200k from a cheap count/estimate) or the field is low-cardinality real column, auto-use the full GROUP BY (it is as fast or faster, and exact). Removes "sample" wording on small tables / narrow time ranges. Small change in `buildFieldTopValuesQuery` + caption.
3. Setting `discover:sampleSize`-style control (500 / 5,000 / 50,000) in the popover or settings, default 5,000, clamp 50,000 and a ClickHouse `max_memory_usage` guard. Gives users the Kibana-like knob; cost warning for Map/String columns at 50k+.
4. Replace newest-N with `ORDER BY cityHash64(...)`/`SAMPLE`-style random sample (needs a SAMPLE BY key; perf tables have none) to remove time bias; costs a full scan, so not recommended unless time bias is reported.
5. Show a "high cardinality" hint when distinct ~ sampled rows instead of a misleading top-5 list (UX only, cheap; pairs with 1 or 2).

## Raw method
Local ClickHouse (`clickhouse-observe-grafana-dev-clickhouse-1`), `clickhouse-client --query_id`, durations/memory from `system.query_log`; 3 runs, last (warm) reported. Accuracy via direct aggregate on perf_logs_10m. No tables created; no code changed.

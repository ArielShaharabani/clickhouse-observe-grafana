# R11-FIELDSPERF: field loading on large / many-JSON-field tables

SQL impact: path list and types sample get `max_threads = 8` (types sample and sampled list also `max_memory_usage = 2e9`), retried without on a readonly/constraint/unknown-setting error; new `system.tables` row-count query; new sampled path list (`distinctJSONPaths` over `LIMIT 5000` subquery) for big overflowing tables.

## CHANGELOG
- Fields: the list is usable as soon as the columns and each JSON column's sample paths are in; the slow whole-table path lists and Map keys enrich it in the background. The sidebar and the breakdown picker show "Loading more fields…" until then.
- Field snapshots: compact storage (JSON paths as tuples, ~5x smaller), per-table cap 1M chars, 2M chars in total; wide tables (thousands of paths) now get the instant field list on revisit. Older snapshots still load.
- Field discovery queries use more threads (`max_threads = 8`) and a memory guard on the samples; a server that refuses the settings (readonly profile) gets the same query without them.
- Very large tables (2M+ rows) whose JSON paths overflow `max_dynamic_paths` read their path list from a 5000-row sample instead of scanning all shared data; the sidebar says so and offers "Scan all fields". A path typed as `<JSON column>.<path>` into a query or filter resolves even when it is not listed.

## Decision
- `loading` = usable (columns + sample paths); new `complete` = background enrichment done. Consumers that must see every field wait for `complete`: Logs URL breakdown drop + one-shot query reconcile, Visualize (`discovering = loading || !complete`, keeps its used-fields lookup), BreakdownPicker's severity fallback. LogDetailDrawer, context/single-doc views, field stats keep `loading` (they derive from column types / row data and re-render as fields grow).
- No metadata-only "dynamic paths" function exists (measured: `JSONDynamicPaths` is per-row, 1.2 s on 500k rows and not a union), so "dynamic paths exact" was not possible; the sampled list is the unioned sample + declared paths + types-sample paths. Rare shared-data paths can be missed; Scan all reads the exact list.
- Sample size 5000 (20k rows cost 0.8 s on 300 shared paths, 5k 0.3 s). Sampling triggers only when system.tables.total_rows >= 2M and the types sample shows more paths than `max_dynamic_paths` (default 1024).
- Snapshot stays localStorage (sync restore needed at first render); IndexedDB not used.
- Default `max_threads = 8` can be overridden by the data view's extra query settings.

## TESTING
Measured on tmp_r11_fieldsperf (500k rows, JSON(max_dynamic_paths=8), 340 paths): full list 1.74 s at max_threads=1 vs 0.42 s at 8; types sample 0.11 s; sampled list 5000 rows 0.3 s vs full 0.4 s (breaks even at ~1M rows, 50M rows full on shared data ~10-40 s per the options doc). perf_logs_50m (declared-path JSON): full 56 ms (8 threads) / 364 ms (1 thread), types sample 5 ms: unchanged, no sampling. Jest: fieldSnapshots, discovery_perf, FieldsPerf. e2e: tests/features/r11-fieldsperf.spec.ts.

## Deferred
- Options 4-6, 8-10 of the options doc; IndexedDB snapshot; a UI for max_threads.

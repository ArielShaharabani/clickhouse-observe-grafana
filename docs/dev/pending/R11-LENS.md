# R11-LENS: Visualize Save no longer waits for all fields

## CHANGELOG
- Visualize: Save / Save and return are enabled as soon as the fields the chart uses are known. A chart on a JSON path no longer waits for the other JSON columns or the Map key scan: each JSON column's complete path list is published as soon as it lands.

## Decision
- Gate was `lensFieldsPending` (chart + Save): a used field outside the columns/sample waited for the whole discovery (all JSON columns + Map keys). Fix is in `useFieldDiscovery` (per-column publish), so the saved panel is built from the same final field set as after a full load (nothing guessed or accepted unvalidated).

## Deferred
- A used Map key still waits for the Map key sample (a data scan); no targeted single-key lookup.
- Timing on perf_logs_50m not measured (no browser run).
- e2e `tests/features/r11-lens.spec.ts` not run.

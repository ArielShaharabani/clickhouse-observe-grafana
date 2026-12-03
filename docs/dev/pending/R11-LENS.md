# R11-LENS: Visualize Save no longer waits for all fields

## CHANGELOG
- Visualize: Save / Save and return are enabled as soon as the fields the chart uses are known. A chart on a Map key no longer waits for the key sample (before, the key was dropped from the in-memory chart until the sample arrived, so an early save lost the breakdown). A JSON path is resolved from the column type (declared paths) or one bounded single-path type lookup; each JSON column's complete path list is also published as soon as it lands.

## Decision
- `src/lens/usedFields.ts`: candidate strings of the (untrusted) lens are parsed into (column, key/path), rebuilt with the discovery's own builders (`buildMapKeyField`, `jsonPathField`) and kept only if they re-serialise to the exact string; never used as SQL text. Map key: from `Map(K,V)`. Declared JSON path: from `JSON(...)`. Dynamic path: `buildJsonPathTypeLookupQuery` (`dynamicType(path)`, first row where set, discovery windows), accepted only if the observed type gives the lens's own expression. `useUsedFields` feeds these into `fields` in LensPage; real fields replace them when listed.
- A Map key not in the capped key sample now stays in the chart (before: dropped after discovery).

## TESTING
- jest: `src/lens/__tests__/usedFields.test.ts` (incl. identical saved panel), `FieldsContext.test.tsx` (per-column publish).
- e2e `tests/features/r11-lens.spec.ts` run: passed (3 incl. auth setup). Timing on perf_logs_50m, Map-key chart with the key sample held 8 s: Save enabled at 9.0 s before, 3.8 s after (3.7 s is the page's own load); chart query with the breakdown 9.0 s before, 1.1 s after.

## Deferred
- A JSON path absent from the lookup window still waits for its column's path list.

# APM-LOGS (feature 20): logs in APM

Spec: `docs/spec/apm/logs.md` (APM-LOGS-01..14). Base: `feat/apm-tracelist` (PR 99). Lab table `otel.otel_logs`.
SQL impact: all raw (`source: 'raw'`) reads of the logs data view; no spanmetrics/service-graph use.

## CHANGELOG
- Service Logs tab (`/apm/services/:svc/logs`): volume bars by normalised level, then log events (Grafana's Logs panel via `PanelRenderer`) or log patterns (table with Events, Change type, Change at, Timeline spark). Mode in URL `mode=patterns` (absent = events).
- "Open in Discover" hands the service pill, the search and the pills that fit logs to Discover on the logs view.
- `TraceLogs` component (trace / span logs, oldest first, padded trace window, "Trace logs in Discover") and `useTraceLogCounts` hook (total, errors, services, logs per span).
- Contracts `contracts/logs.ts`: events, volume, patterns, trace logs, trace counts, error log groups (`errorLogGroupsQuery`, `dedupeLogErrors`), `levelSql`, `errorSql`.
- Severity: SeverityNumber ranges, text fallback only when the number is 0.
- APM settings: logs data view (existing) plus logs span id and severity number column roles (`logsSpanIdColumn`, `logsSeverityNumberColumn`); the Logs tab is hidden when no logs view resolves.
- Logs view auto-detection prefers the same datasource and database as the traces view.
- `ApmChart` gains `chartType: 'bar'` and a `count` format.

## Decisions
- Vanilla Grafana first: events use the built-in Logs panel (level colours, details, wrapping) rather than an embedded `LogsExplorer` (the spec's "embedded Discover" needs an embedded mode that does not exist; Discover remains one click away). Volume uses the shared `ApmChart` (Visualize XY) stacked bars. Patterns use `InteractiveTable`.
- Patterns: every token with a digit becomes `*` (fixes the spec's product-id defect without a second pass), grouped in ClickHouse per timeline bucket, merged and top-100 in TS.
- Error log = `SeverityNumber >= 17` OR `exception.type` set OR normalised level error/fatal. Dedupe vs span errors is per group via the sample trace+span key (`spanErrorKey`); the Errors owner supplies the span-side key set.
- Search: KQL compiled against the logs view; pills on span fields dropped with a visible note.

## Integration points for other agents
- Trace page / waterfall flyout (apm-waterfall): `<TraceLogs traceId start end spanId? />` from `components/TraceLogs.tsx` (props stable; `spanId` = "Logs for this span"). Badge/glyph: `useTraceLogCounts(traceId, start, end)` returns `bySpan` map. Renders nothing when no logs view.
- Transaction sample card (apm-txn): same component in a `Logs (N)` tab.
- Errors (apm-errors): `errorLogGroupsQuery(scope)` + `dedupeLogErrors(groups, spanErrorKeys)`; scope from `useLogsScope()`.
- Shared files touched: `settings.ts`, `constants.ts` (`APM_URL.logMode`), `ApmChart.tsx`, `ApmSettingsSection.tsx`, `ServicePage.tsx` (route + tab hiding), `dataLayer.test.ts`.

## Data source per panel
Log volume / events / patterns / trace logs / counts / error groups: raw logs table.

## Measurements (lab, 3 d, 3.0M log rows)
All six contracts execute without error. Error-log groups query on the whole table ran in 1.6 s (cold, no service filter); service-scoped queries use the `ServiceName` sort key.

## TESTING
- jest `src/apm/__tests__/logs.test.ts` (SQL shape, mapping, levels, patterns, trace counts, error groups, dedupe).
- e2e `tests/features/apm-logs.spec.ts`: not run (coordinator).

## Deferred
- APM-LOGS-01 admin correlation-health panel, save-time validation query, environment column override, configurable threshold (fixed 17).
- APM-LOGS-02 embedded Discover, empty-state hint by 3-day count; Logs tab visibility by data (hidden only when no view).
- APM-LOGS-04 pattern actions (filter for/out, details flyout), 30% sampling label.
- APM-LOGS-06 inbound `spanId` key in Discover (span link seeds a pill by URL filter instead), "Open in APM" from Discover rows.
- APM-LOGS-12 overview log charts, 13 alerts, 14 EventName chips / blank body fallback (body empty rows currently blank).

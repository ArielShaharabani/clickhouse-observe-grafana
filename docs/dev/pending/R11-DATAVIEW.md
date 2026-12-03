# R11-DATAVIEW: data view type presets

## CHANGELOG
- Create/Edit data view: a "Data view type" segmented control (Logs (OTel) / Traces (OTel) / Generic). Logs/Traces prefill the default table (otel_logs / otel_traces), time, message, level, service, trace and attribute columns; Traces maps SpanName as the message ("Span name field"), StatusCode as level, and pins SpanId, ParentSpanId, Duration. Generic assumes nothing. A gentle warning lists preset columns the chosen table lacks (never blocks saving). Replaces the "apply OTel preset" checkbox.

## Decision
- No new stored field: `isOtel` = preset is not Generic; editing infers the preset (OTel + SpanName/trace table = Traces, OTel = Logs, else Generic). Pure logic in `src/sql/viewPresets.ts`.

## TESTING
- jest: src/sql/__tests__/viewPresets.test.ts. e2e: tests/features/r10-user-list.spec.ts (segmented control) - not run.

## Deferred
- Modal-level jest test; Duration/SpanId pins only apply if field discovery lists them.

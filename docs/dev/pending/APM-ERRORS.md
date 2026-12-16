# APM-ERRORS: Errors tab and error group page (feature 9)

SQL impact: new read-only queries on `otel.otel_traces` (exception span events) and `otel.otel_logs` (error logs). No DDL.

## CHANGELOG
- APM service Errors tab: Failed transaction rate and Error occurrences (bars) charts, error groups table (Group ID, Type, message, Unhandled, Last seen, Occurrences with sparkline), client-side search by message or type, Discover hand-off of the failed spans.
- Errors from logs section (when an `otel_logs` data view exists): logs at severity ERROR or above, or with an `exception.type`, flagged "Log" or "Log + span event" (APM-LOGS-11); link to the trace and to Discover.
- Error group page `/services/:service/errors/:groupId`: occurrences chart, sample pager (`sample` URL key, newest first), summary line, exception message, stack trace and metadata tabs (copy buttons), links to the trace (`apm/traces/:traceId?span=`), the transaction and Discover (TraceId + SpanId pills).
- `ApmChart` gets an optional `chartType: 'line' | 'bar'` and a `count` value format.

## Decision
- Source is raw spans only: an error is an `exception` span event (spanmetrics and service graph carry none). One `errs` CTE (contracts/errors.ts) feeds groups, sparklines, distribution, samples and detail.
- Grouping key = md5(type + normalised stack frame tokens (function names, no line numbers/args) ; message only when type and stack are empty). Raw stack and messages are never hashed (rebase DC-ERR-01). Kibana's strict "type only" rule is a one-line change (drop `frameTokens`).
- Span started up to 5 min before the range can throw inside it: the span scan widens `Timestamp` by 5 min, the event time (`EvTs`) is what the range applies to.
- Search bar, pills and environment apply to the span carrying the event.
- Sample detail is pinned to the sample's TraceId + SpanId (bloom-friendly) and recomputes the deterministic `error_id`; the transaction name is the span's own when it is a transaction, else its parent's (one hop, DC-ERR-04 caveat).
- Sample selection uses the existing `sample` URL key (index) instead of a new `errorId` key, so no shared constants change.
- Vanilla Grafana: InteractiveTable, Tab/TabsBar, Badge, IconButton, Grafana Sparkline (via `Spark`); the charts are Observe's XyChart through `ApmChart`. No Grafana panel fits (bars with brush-to-range, same look as Visualize).
- Errors from logs are listed, not merged into the groups: the lab's error logs duplicate span events (6/6), so a flag avoids double counting instead of a second grouping.

## Data source per panel
| Panel | Source | Lab query ms (60 min) |
| --- | --- | --- |
| Failed transaction rate | raw | ~150 |
| Error occurrences, groups, sparklines | raw (`errs`) | ~250 (127k events for accounting) |
| Samples / detail | raw (detail pinned to trace) | ~180 / ~100 |
| Errors from logs | raw logs + span subquery | ~870 (3 h) |

## TESTING
| Case | Status |
| --- | --- |
| jest: contracts SQL shape + maps, helpers (`src/apm/__tests__/errors.test.ts`) | 13 pass |
| e2e `tests/features/apm-errors.spec.ts` (list, search, group, pager, trace link, metadata) | not run (coordinator) |
| Manual browser check on the lab (screenshots `C:\Users\Ariel\co-wt\apm-errors-shots\`) | done |

## Deferred
- Environment filter uses the shell's condition; "Not defined" handling is the shell's.
- Structured Java frames, `culprit`, comparison series on the charts, user-agent/http header line of the sample (no such data for most spans).
- Jump from the waterfall "View error" is the waterfall owner's link; this page reads `sample` only.
- Error logs are not merged into groups by key (see Decision); log-only errors have no group page.
- Chart bar click/brush: brush sets the range (shared); no click-to-filter.

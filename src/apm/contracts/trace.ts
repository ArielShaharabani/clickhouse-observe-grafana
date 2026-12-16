/**
 * Waterfall data (feature 4): DC-WF-01 trace items, DC-WF-03 span detail and trace errors, re-based
 * in docs/spec/apm/rebase/waterfall-errors.md. All raw spans; the tree, skew and critical path are
 * client side (components/waterfall/tree.ts).
 *
 * The trace is looked up in `<traces table>_trace_id_ts` first: it gives the window the spans are in,
 * so the span query prunes partitions however old the trace link is. `LIMIT 1 BY SpanId` drops the
 * exact duplicates the browser SDK sends.
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { RAW_KIND, RAW_STATUS_ERROR } from '../constants';
import { toMillis } from './rows';
import { ContractQuery, Row } from './useContract';

/** Hard cap of spans drawn (DC-WF-01 `traceItemsMax`). */
export const TRACE_MAX_ITEMS = 5000;
/** The exporter's trace-id lookup table suffix. */
export const TRACE_LOOKUP_SUFFIX = '_trace_id_ts';
/** Trace ids are 32 hex digits; anything else never reaches SQL as an identifier. */
const TRACE_ID_PATTERN = /^[0-9a-fA-F]{1,64}$/;
const EXCEPTION_EVENT = 'exception';
/** Kibana reads incoming links in a +-4 day window around the trace (DC-WF-03). */
const LINK_WINDOW_DAYS = 4;
const MAX_ERRORS = 1000;

export type Outcome = 'success' | 'failure';

export interface TraceInput {
  database: string;
  tracesTable: string;
  traceId: string;
}

export interface TraceItem {
  id: string;
  parentId: string;
  name: string;
  service: string;
  timestampUs: number;
  durationUs: number;
  kind: string;
  isTransaction: boolean;
  outcome: Outcome;
  /** db | messaging | external | '' (DC-WF-01). */
  spanType: string;
  /** postgresql, grpc, http ... */
  spanSubtype: string;
  httpStatus: number;
  /** Exception events on this span. */
  errorCount: number;
  outgoingLinks: number;
}

export interface TraceError {
  spanId: string;
  timestampUs: number;
  type: string;
  message: string;
  stack: string;
}

export interface KeyValue {
  key: string;
  value: string;
}

export interface SpanDetail {
  id: string;
  statusMessage: string;
  statusCode: string;
  scope: string;
  timestampMs: number;
  spanAttributes: KeyValue[];
  resourceAttributes: KeyValue[];
  /** Outgoing links as `traceId:spanId`. */
  links: Array<{ traceId: string; spanId: string }>;
  /** Spans in other traces that link to this one. */
  incomingLinks: number;
}

/** Is `value` usable as a trace id? URL input is untrusted. */
export function isTraceId(value: string): boolean {
  return TRACE_ID_PATTERN.test(value);
}

/** DC-WF-01: the spans of one trace, parentless first. */
export function traceItemsQuery(input: TraceInput): ContractQuery<TraceItem[]> | null {
  if (!isTraceId(input.traceId)) {
    return null;
  }
  const status = `toUInt32OrZero(coalesce(nullIf(SpanAttributes['http.response.status_code'], ''), SpanAttributes['http.status_code']))`;
  const db = `coalesce(nullIf(SpanAttributes['db.system.name'], ''), SpanAttributes['db.system'])`;
  const rpc = `(SpanAttributes['rpc.system'] != '' OR SpanAttributes['rpc.system.name'] != '')`;
  const http = `(SpanAttributes['http.request.method'] != '' OR SpanAttributes['http.method'] != '')`;
  return {
    id: 'DC-WF-01',
    source: 'raw',
    sql: `${traceWindow(input)}
SELECT SpanId AS id, SpanName AS name, ServiceName AS service,
  toUnixTimestamp64Micro(Timestamp) AS timestampUs, intDiv(Duration, 1000) AS durationUs, ParentSpanId AS parentId,
  SpanKind AS kind,
  (ParentSpanId = '' OR SpanKind IN (${quoteString(RAW_KIND.server)}, ${quoteString(RAW_KIND.consumer)})) AS isTransaction,
  multiIf(StatusCode = ${quoteString(RAW_STATUS_ERROR)}, 'failure',
    StatusCode = 'Unset' AND SpanKind = ${quoteString(RAW_KIND.server)} AND ${status} >= 500, 'failure',
    StatusCode = 'Unset' AND SpanKind = ${quoteString(RAW_KIND.client)} AND ${status} >= 400, 'failure', 'success') AS outcome,
  multiIf(${db} != '', 'db', SpanAttributes['messaging.system'] != '', 'messaging', ${http} OR ${rpc}, 'external', '') AS spanType,
  coalesce(nullIf(${db}, ''), nullIf(SpanAttributes['messaging.system'], ''), nullIf(SpanAttributes['rpc.system'], ''),
    nullIf(SpanAttributes['rpc.system.name'], ''), if(${http}, 'http', '')) AS spanSubtype,
  ${status} AS httpStatus,
  arrayCount(n -> n = ${quoteString(EXCEPTION_EVENT)}, Events.Name) AS errorCount,
  length(Links.TraceId) AS outgoingLinks
${tracesFrom(input)}
ORDER BY (ParentSpanId != '') ASC, Duration DESC, Timestamp ASC
LIMIT 1 BY SpanId
LIMIT ${TRACE_MAX_ITEMS}
SETTINGS max_execution_time = 30, max_memory_usage = 500000000`,
    map: (rows) =>
      rows.map((r) => ({
        id: String(r.id),
        parentId: String(r.parentId ?? ''),
        name: String(r.name ?? ''),
        service: String(r.service ?? ''),
        timestampUs: Number(r.timestampUs),
        durationUs: Number(r.durationUs),
        kind: String(r.kind ?? ''),
        isTransaction: Boolean(Number(r.isTransaction)),
        outcome: String(r.outcome) === 'failure' ? 'failure' : 'success',
        spanType: String(r.spanType ?? ''),
        spanSubtype: String(r.spanSubtype ?? ''),
        httpStatus: Number(r.httpStatus ?? 0),
        errorCount: Number(r.errorCount ?? 0),
        outgoingLinks: Number(r.outgoingLinks ?? 0),
      })),
  };
}

/** DC-WF-03 trace errors: the exception events of the trace, newest first. */
export function traceErrorsQuery(input: TraceInput): ContractQuery<TraceError[]> | null {
  if (!isTraceId(input.traceId)) {
    return null;
  }
  return {
    id: 'DC-WF-03-errors',
    source: 'raw',
    sql: `${traceWindow(input)}
SELECT SpanId AS spanId, toUnixTimestamp64Micro(evTs) AS timestampUs, evAttr['exception.type'] AS type,
  evAttr['exception.message'] AS message, evAttr['exception.stacktrace'] AS stack
${tracesFrom(input, 'ARRAY JOIN Events.Timestamp AS evTs, Events.Name AS evName, Events.Attributes AS evAttr')}
  AND evName = ${quoteString(EXCEPTION_EVENT)}
ORDER BY evTs DESC
LIMIT ${MAX_ERRORS}`,
    map: (rows) =>
      rows.map((r) => ({
        spanId: String(r.spanId),
        timestampUs: Number(r.timestampUs),
        type: String(r.type ?? ''),
        message: String(r.message ?? ''),
        stack: String(r.stack ?? ''),
      })),
  };
}

/** DC-WF-03 flyout: the attributes of one span (Metadata tab) and its links. */
export function spanDetailQuery(input: TraceInput & { spanId: string }): ContractQuery<SpanDetail | null> | null {
  if (!isTraceId(input.traceId) || !isTraceId(input.spanId)) {
    return null;
  }
  return {
    id: 'DC-WF-03',
    source: 'raw',
    sql: `${traceWindow(input)}
SELECT SpanId AS id, StatusMessage AS statusMessage, StatusCode AS statusCode, ScopeName AS scope,
  toUnixTimestamp64Milli(Timestamp) AS timestampMs,
  mapKeys(SpanAttributes) AS spanKeys, mapValues(SpanAttributes) AS spanVals,
  mapKeys(ResourceAttributes) AS resKeys, mapValues(ResourceAttributes) AS resVals,
  Links.TraceId AS linkTraces, Links.SpanId AS linkSpans,
  (SELECT count() FROM ${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}
   ARRAY JOIN Links.TraceId AS lTrace, Links.SpanId AS lSpan
   WHERE Timestamp BETWEEN (SELECT s FROM win) - INTERVAL ${LINK_WINDOW_DAYS} DAY AND (SELECT e FROM win) + INTERVAL ${LINK_WINDOW_DAYS} DAY
     AND lTrace = ${quoteString(input.traceId)} AND lSpan = ${quoteString(input.spanId)}) AS incoming
${tracesFrom(input)}
AND SpanId = ${quoteString(input.spanId)}
LIMIT 1`,
    map: (rows) => (rows.length > 0 ? mapDetail(rows[0]) : null),
  };
}

function mapDetail(r: Row): SpanDetail {
  const traces = Array.isArray(r.linkTraces) ? (r.linkTraces as string[]) : [];
  const spans = Array.isArray(r.linkSpans) ? (r.linkSpans as string[]) : [];
  return {
    id: String(r.id),
    statusMessage: String(r.statusMessage ?? ''),
    statusCode: String(r.statusCode ?? ''),
    scope: String(r.scope ?? ''),
    timestampMs: toMillis(r.timestampMs),
    spanAttributes: zipPairs(r.spanKeys, r.spanVals),
    resourceAttributes: zipPairs(r.resKeys, r.resVals),
    links: traces.map((t, i) => ({ traceId: t, spanId: spans[i] ?? '' })),
    incomingLinks: Number(r.incoming ?? 0),
  };
}

function zipPairs(keys: unknown, values: unknown): KeyValue[] {
  const ks = Array.isArray(keys) ? keys : [];
  const vs = Array.isArray(values) ? values : [];
  return ks.map((k, i) => ({ key: String(k), value: String(vs[i] ?? '') })).sort((a, b) => a.key.localeCompare(b.key));
}

/** The trace's time window from the lookup table; `Start`/`End` are whole seconds, hence the +1 s. */
function traceWindow(input: TraceInput): string {
  const lookup = `${quoteIdentifier(input.database)}.${quoteIdentifier(`${input.tracesTable}${TRACE_LOOKUP_SUFFIX}`)}`;
  return `WITH win AS (SELECT min(Start) AS s, max(End) + 1 AS e FROM ${lookup} WHERE TraceId = ${quoteString(input.traceId)})`;
}

function tracesFrom(input: TraceInput, join = ''): string {
  return `FROM ${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}${join ? `\n${join}` : ''}
WHERE TraceId = ${quoteString(input.traceId)} AND Timestamp BETWEEN (SELECT s FROM win) AND (SELECT e FROM win)`;
}

export interface SpanLog {
  timestampMs: number;
  severity: string;
  service: string;
  body: string;
}

export interface SpanLogsInput {
  database: string;
  logsTable: string;
  traceId: string;
  /** Empty = every log of the trace. */
  spanId: string;
  /** The window the logs are searched in (span bounds widened by the caller). */
  fromMs: number;
  toMs: number;
}

const MAX_LOGS = 200;

/** Logs of a trace or one span from the logs view (APM-WATERFALL-01 Logs tab, flyout logs); null while no id. */
export function spanLogsQuery(input: SpanLogsInput): ContractQuery<SpanLog[]> | null {
  if (!isTraceId(input.traceId) || (input.spanId !== '' && !isTraceId(input.spanId))) {
    return null;
  }
  const span = input.spanId ? ` AND SpanId = ${quoteString(input.spanId)}` : '';
  return {
    id: 'DC-WF-logs',
    source: 'raw',
    sql: `SELECT toUnixTimestamp64Milli(Timestamp) AS timestampMs, SeverityText AS severity, ServiceName AS service, Body AS body
FROM ${quoteIdentifier(input.database)}.${quoteIdentifier(input.logsTable)}
WHERE TraceId = ${quoteString(input.traceId)}${span}
  AND Timestamp BETWEEN fromUnixTimestamp64Milli(${Math.floor(input.fromMs)}) AND fromUnixTimestamp64Milli(${Math.ceil(input.toMs)})
ORDER BY Timestamp ASC
LIMIT ${MAX_LOGS}`,
    map: (rows) =>
      rows.map((r) => ({
        timestampMs: Number(r.timestampMs),
        severity: String(r.severity ?? ''),
        service: String(r.service ?? ''),
        body: String(r.body ?? ''),
      })),
  };
}

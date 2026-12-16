/**
 * Errors (feature 9): DC-ERR-01..06 re-based in docs/spec/apm/rebase/waterfall-errors.md, plus the
 * errors from logs of docs/spec/apm/logs.md APM-LOGS-11.
 *
 * Source: raw spans only (an error is an `exception` span event; spanmetrics and the service graph
 * carry no events). Every query shares the `errs` CTE: one row per exception event with its span,
 * its grouping key (md5 of the exception type and the normalised stack frames) and a deterministic
 * error id. The search bar, filter pills and environment apply to the span the event sits on.
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { RAW_KIND } from '../constants';
import { RAW_FAILED, RAW_TRANSACTION } from '../sql/raw';
import { toMillis } from './rows';
import { ContractQuery, Row } from './useContract';

/** The span event OTel SDKs record exceptions as, and its attributes. */
const EXCEPTION_EVENT = 'exception';
const EXC = {
  type: 'exception.type',
  message: 'exception.message',
  stack: 'exception.stacktrace',
  escaped: 'exception.escaped',
} as const;

/** Shown when an exception has a type but no message (Kibana's `[EMPTY]`). */
export const EMPTY_MESSAGE = '[EMPTY]';

/** A span started up to this long before the range can still throw inside it (DC-ERR-01 caveat). */
const SPAN_LOOKBACK_MINUTES = 5;
/** Group list cap, like Kibana's 500 + 1 detection of "more". */
export const ERROR_GROUP_LIMIT = 500;
/** Samples of one group (Kibana's occurrences cap). */
export const ERROR_SAMPLE_LIMIT = 10_000;
/** Error logs shown on the tab. */
export const ERROR_LOG_LIMIT = 100;
/** Group id characters Kibana shows. */
export const GROUP_ID_SHORT = 5;

/** Severity from which a log is an error (OTel ERROR = 17); logs.md APM-LOGS-11. */
const LOG_ERROR_SEVERITY = 17;

export interface ErrorsInput {
  database: string;
  tracesTable: string;
  service: string;
  /** Search bar / pills / environment conditions (raw span columns). */
  conditions: string[];
}

export interface ErrorGroup {
  groupId: string;
  occurrences: number;
  lastSeen: number;
  message: string;
  type: string;
  handled: boolean;
  traceId: string;
}

export interface ErrorPoint {
  time: number;
  count: number;
}

export interface ErrorSample {
  errorId: string;
  traceId: string;
  spanId: string;
  time: number;
}

export interface ErrorDetail {
  errorId: string;
  groupId: string;
  time: number;
  type: string;
  message: string;
  handled: boolean;
  stack: string;
  traceId: string;
  spanId: string;
  spanName: string;
  spanKind: string;
  isTransaction: boolean;
  /** The transaction the error belongs to (own name, or the parent span's for a child span). */
  transactionName: string;
  serviceName: string;
  spanAttributes: Record<string, string>;
  resourceAttributes: Record<string, string>;
}

export interface FailedRatePoint {
  time: number;
  rate: number | null;
}

export interface ErrorLog {
  time: number;
  type: string;
  message: string;
  traceId: string;
  spanId: string;
  severity: string;
  /** The same exception is also a span event (counted in the groups above). */
  alsoSpanEvent: boolean;
}

/** DC-ERR-02: error groups of the service, most occurrences first. */
export function errorGroupsQuery(input: ErrorsInput): ContractQuery<ErrorGroup[]> {
  return {
    id: 'DC-ERR-02',
    source: 'raw',
    sql: `${errsCte(input)}
SELECT grouping_key AS groupId, count() AS occurrences, toUnixTimestamp64Milli(max(ts)) AS lastSeen,
    argMax(message, ts) AS message, argMax(type, ts) AS type, argMax(handled, ts) AS handled, argMax(TraceId, ts) AS traceId
FROM errs
GROUP BY grouping_key
ORDER BY occurrences DESC, grouping_key ASC
LIMIT ${ERROR_GROUP_LIMIT + 1}
SETTINGS max_execution_time = 30`,
    map: (rows) =>
      rows.map((r) => ({
        groupId: String(r.groupId ?? ''),
        occurrences: Number(r.occurrences ?? 0),
        lastSeen: Number(r.lastSeen ?? 0),
        message: String(r.message ?? ''),
        type: String(r.type ?? ''),
        handled: Number(r.handled ?? 1) !== 0,
        traceId: String(r.traceId ?? ''),
      })),
  };
}

/** DC-ERR-03: occurrences per bucket for the listed groups (table sparklines). */
export function errorGroupSparklinesQuery(
  input: ErrorsInput & { groupIds: string[]; bucketSeconds: number }
): ContractQuery<Map<string, ErrorPoint[]>> {
  const ids = input.groupIds.map(quoteString).join(', ') || "''";
  return {
    id: 'DC-ERR-03',
    source: 'raw',
    sql: `${errsCte(input, [`grouping_key IN (${ids})`])}
SELECT grouping_key AS groupId, ${bucketMs(input.bucketSeconds)} AS bucket, count() AS n
FROM errs
GROUP BY groupId, bucket ORDER BY bucket`,
    map: (rows) => {
      const out = new Map<string, ErrorPoint[]>();
      for (const r of rows) {
        const id = String(r.groupId ?? '');
        out.set(id, [...(out.get(id) ?? []), { time: toMillis(r.bucket), count: Number(r.n ?? 0) }]);
      }
      return out;
    },
  };
}

/** DC-ERR-04: error occurrences over time, of the whole service or one group. */
export function errorDistributionQuery(
  input: ErrorsInput & { groupId?: string; bucketSeconds: number }
): ContractQuery<ErrorPoint[]> {
  return {
    id: 'DC-ERR-04',
    source: 'raw',
    sql: `${errsCte(input, input.groupId ? [`grouping_key = ${quoteString(input.groupId)}`] : [])}
SELECT ${bucketMs(input.bucketSeconds)} AS bucket, count() AS n
FROM errs GROUP BY bucket ORDER BY bucket`,
    map: (rows) => rows.map((r) => ({ time: toMillis(r.bucket), count: Number(r.n ?? 0) })),
  };
}

/** The failed transaction rate of the service (the Errors tab chart; same rule as the overview). */
export function failedRateQuery(input: ErrorsInput & { bucketSeconds: number }): ContractQuery<FailedRatePoint[]> {
  return {
    id: 'DC-OVR-03',
    source: 'raw',
    sql: `SELECT toStartOfInterval(Timestamp, INTERVAL ${Math.round(input.bucketSeconds)} SECOND) AS bucket,
    count() AS calls, countIf(${RAW_FAILED}) AS failures
FROM ${table(input)}
WHERE ${[
      `ServiceName = ${quoteString(input.service)}`,
      'Timestamp >= $__fromTime AND Timestamp <= $__toTime',
      RAW_TRANSACTION,
      ...input.conditions,
    ].join('\n  AND ')}
GROUP BY bucket ORDER BY bucket`,
    map: (rows) =>
      rows.map((r) => {
        const calls = Number(r.calls ?? 0);
        return { time: toMillis(r.bucket), rate: calls > 0 ? Number(r.failures ?? 0) / calls : null };
      }),
  };
}

/** DC-ERR-05: the samples of a group, newest first. */
export function errorSamplesQuery(input: ErrorsInput & { groupId: string }): ContractQuery<ErrorSample[]> {
  return {
    id: 'DC-ERR-05',
    source: 'raw',
    sql: `${errsCte(input, [`grouping_key = ${quoteString(input.groupId)}`])}
SELECT error_id AS errorId, TraceId AS traceId, SpanId AS spanId, toUnixTimestamp64Milli(ts) AS time
FROM errs ORDER BY ts DESC, error_id ASC LIMIT ${ERROR_SAMPLE_LIMIT}`,
    map: (rows) =>
      rows.map((r) => ({
        errorId: String(r.errorId ?? ''),
        traceId: String(r.traceId ?? ''),
        spanId: String(r.spanId ?? ''),
        time: Number(r.time ?? 0),
      })),
  };
}

/**
 * DC-ERR-06: one sample with its span and its transaction name. The scan is pinned to the sample's
 * trace and span, so it costs one bloom lookup however busy the range is.
 */
export function errorDetailQuery(input: ErrorsInput & { sample: ErrorSample }): ContractQuery<ErrorDetail | null> {
  const { sample } = input;
  const pinned = [`TraceId = ${quoteString(sample.traceId)}`, `SpanId = ${quoteString(sample.spanId)}`];
  return {
    id: 'DC-ERR-06',
    source: 'raw',
    sql: `${errsCte(input, [`error_id = ${quoteString(sample.errorId)}`], pinned)}
SELECT e.error_id AS errorId, e.grouping_key AS groupId, toUnixTimestamp64Milli(e.ts) AS time, e.type AS type,
    e.message AS message, e.handled AS handled, e.stack AS stack, e.TraceId AS traceId, e.SpanId AS spanId,
    e.SpanName AS spanName, e.SpanKind AS spanKind, e.isTxn AS isTxn, e.ServiceName AS serviceName,
    if(e.isTxn, e.SpanName, p.SpanName) AS transactionName, e.SpanAttributes AS spanAttributes, e.ResourceAttributes AS resourceAttributes
FROM errs e
LEFT JOIN (
  SELECT SpanId, SpanName FROM ${table(input)}
  WHERE TraceId = ${quoteString(sample.traceId)} AND Timestamp >= $__fromTime - INTERVAL ${SPAN_LOOKBACK_MINUTES} MINUTE AND Timestamp <= $__toTime
  LIMIT 1 BY SpanId
) p ON p.SpanId = e.ParentSpanId
LIMIT 1`,
    map: (rows) => (rows[0] ? toDetail(rows[0]) : null),
  };
}

/**
 * APM-LOGS-11: error logs of the service: severity ERROR or above, or any log with an exception
 * type. `alsoSpanEvent` flags the ones whose span already has the exception event, which the
 * groups above count (so logs and groups are never added up).
 */
export function errorLogsQuery(input: {
  database: string;
  logsTable: string;
  tracesTable: string;
  service: string;
}): ContractQuery<ErrorLog[]> {
  const logs = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.logsTable)}`;
  return {
    id: 'DC-ERR-07',
    source: 'raw',
    sql: `SELECT toUnixTimestamp64Milli(Timestamp) AS time, LogAttributes['${EXC.type}'] AS type,
    if(LogAttributes['${EXC.message}'] != '', LogAttributes['${EXC.message}'], Body) AS message,
    TraceId AS traceId, SpanId AS spanId, SeverityText AS severity,
    (TraceId != '' AND (TraceId, SpanId) IN (
      SELECT TraceId, SpanId FROM ${table(input)}
      WHERE ServiceName = ${quoteString(input.service)} AND Timestamp >= $__fromTime - INTERVAL ${SPAN_LOOKBACK_MINUTES} MINUTE AND Timestamp <= $__toTime
        AND has(Events.Name, ${quoteString(EXCEPTION_EVENT)})
    )) AS alsoSpanEvent
FROM ${logs}
WHERE ServiceName = ${quoteString(input.service)} AND Timestamp >= $__fromTime AND Timestamp <= $__toTime
  AND (SeverityNumber >= ${LOG_ERROR_SEVERITY} OR LogAttributes['${EXC.type}'] != '')
ORDER BY Timestamp DESC LIMIT ${ERROR_LOG_LIMIT}`,
    map: (rows) =>
      rows.map((r) => ({
        time: Number(r.time ?? 0),
        type: String(r.type ?? ''),
        message: String(r.message ?? ''),
        traceId: String(r.traceId ?? ''),
        spanId: String(r.spanId ?? ''),
        severity: String(r.severity ?? ''),
        alsoSpanEvent: Number(r.alsoSpanEvent ?? 0) !== 0,
      })),
  };
}

/** Kibana's display id: the first characters of the group id. */
export function shortGroupId(groupId: string): string {
  return groupId.slice(0, GROUP_ID_SHORT);
}

/** First non-empty line of an exception message (database errors carry long multi-line texts). */
export function messageTitle(message: string): string {
  return (
    message
      .split('\n')
      .find((l) => l.trim() !== '')
      ?.trim() ?? message
  );
}

/** Group ids are md5 hex; anything else in the URL is not a group. */
export function isGroupId(value: string | undefined): value is string {
  return value !== undefined && /^[0-9a-f]{32}$/.test(value);
}

/** Next/previous sample index clamped to the list. */
export function clampSample(index: number, total: number): number {
  return Math.max(0, Math.min(total - 1, Number.isFinite(index) ? Math.trunc(index) : 0));
}

/**
 * The `errs` CTE. `outer` conditions use the CTE's columns (grouping_key, error_id, ts); `inner`
 * ones the span columns. Span-level scope: service, the search conditions, and the exception filter
 * that prunes spans before the array join.
 */
function errsCte(input: ErrorsInput, outer: string[] = [], inner: string[] = []): string {
  const stackLines = `arrayFilter(l -> match(l, '^\\\\s*at\\\\s'), splitByChar('\\n', stack))`;
  const frame = `replaceRegexpOne(replaceRegexpOne(extract(l, '^\\\\s*at\\\\s+(.*)$'), '\\\\s*\\\\(.*$', ''), ':[0-9]+(:[0-9]+)?$', '')`;
  const spanWhere = [
    `ServiceName = ${quoteString(input.service)}`,
    `Timestamp >= $__fromTime - INTERVAL ${SPAN_LOOKBACK_MINUTES} MINUTE AND Timestamp <= $__toTime`,
    `has(Events.Name, ${quoteString(EXCEPTION_EVENT)})`,
    ...inner,
    ...input.conditions,
  ];
  const outerWhere = ['ts >= $__fromTime AND ts <= $__toTime', ...outer];
  return `WITH errs AS (
  SELECT * FROM (
    SELECT EvTs AS ts, ServiceName, TraceId, SpanId, ParentSpanId, SpanKind, SpanName, StatusCode,
      (ParentSpanId = '' OR SpanKind IN (${quoteString(RAW_KIND.server)}, ${quoteString(RAW_KIND.consumer)})) AS isTxn,
      ResourceAttributes, SpanAttributes,
      EvAttr['${EXC.type}'] AS type,
      if(EvAttr['${EXC.message}'] = '' AND EvAttr['${EXC.type}'] != '', '${EMPTY_MESSAGE}', EvAttr['${EXC.message}']) AS message,
      NOT (EvAttr['${EXC.escaped}'] = 'true') AS handled,
      EvAttr['${EXC.stack}'] AS stack,
      arrayStringConcat(arrayMap(l -> ${frame}, ${stackLines}), '|') AS frameTokens,
      lower(hex(MD5(concat(type, frameTokens, if(type = '' AND frameTokens = '', message, ''))))) AS grouping_key,
      lower(hex(MD5(concat(TraceId, SpanId, toString(idx), toString(EvTs))))) AS error_id
    FROM ${table(input)}
    ARRAY JOIN Events.Timestamp AS EvTs, Events.Name AS EvName, Events.Attributes AS EvAttr, arrayEnumerate(Events.Name) AS idx
    WHERE ${spanWhere.join('\n      AND ')}
      AND EvName = ${quoteString(EXCEPTION_EVENT)} AND (EvAttr['${EXC.type}'] != '' OR EvAttr['${EXC.message}'] != '')
  ) WHERE ${outerWhere.join(' AND ')}
)`;
}

function toDetail(r: Row): ErrorDetail {
  return {
    errorId: String(r.errorId ?? ''),
    groupId: String(r.groupId ?? ''),
    time: Number(r.time ?? 0),
    type: String(r.type ?? ''),
    message: String(r.message ?? ''),
    handled: Number(r.handled ?? 1) !== 0,
    stack: String(r.stack ?? ''),
    traceId: String(r.traceId ?? ''),
    spanId: String(r.spanId ?? ''),
    spanName: String(r.spanName ?? ''),
    spanKind: String(r.spanKind ?? ''),
    isTransaction: Number(r.isTxn ?? 0) !== 0,
    transactionName: String(r.transactionName ?? ''),
    serviceName: String(r.serviceName ?? ''),
    spanAttributes: stringMap(r.spanAttributes),
    resourceAttributes: stringMap(r.resourceAttributes),
  };
}

function stringMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object') {
    return {};
  }
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, String(x)]));
}

/** Epoch-aligned bucket start in ms (DC-ERR-03/04), so the buckets line up with the charts. */
function bucketMs(bucketSeconds: number): string {
  const ms = Math.max(1, Math.round(bucketSeconds)) * 1000;
  return `intDiv(toUnixTimestamp64Milli(ts), ${ms}) * ${ms}`;
}

function table(input: Pick<ErrorsInput, 'database' | 'tracesTable'>): string {
  return `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
}

/** Zero-fills a bucketed series over the range, so bars and sparklines show empty buckets. */
export function fillBuckets(points: ErrorPoint[], fromMs: number, toMs: number, bucketMillis: number): ErrorPoint[] {
  const byTime = new Map(points.map((p) => [p.time, p.count]));
  const out: ErrorPoint[] = [];
  for (let t = Math.floor(fromMs / bucketMillis) * bucketMillis; t <= toMs; t += bucketMillis) {
    out.push({ time: t, count: byTime.get(t) ?? 0 });
  }
  return out;
}

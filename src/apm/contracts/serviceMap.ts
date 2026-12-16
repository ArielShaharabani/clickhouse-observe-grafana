/**
 * DC-MAP-01 (graph source data), HyperDX style: the edges and node stats of the service map come
 * from raw spans, sampled by trace (`cityHash64(TraceId) % N = 0`, counts multiplied back by N).
 * Model: ClickStack `useServiceMap.tsx` (`getServiceMapQuery`).
 *
 * - Rows `edge` / `node`: SERVER / CONSUMER spans LEFT JOIN their parent CLIENT / PRODUCER span
 *   (same TraceId, parent = client SpanId), `GROUP BY GROUPING SETS ((server, client), (server))`:
 *   one pass gives every service -> service edge and each service's own received calls, error
 *   count and latency quantiles (p50 / p95 / p99).
 * - Rows `dep`: exit spans with no instrumented child (LEFT ANTI JOIN) are calls to a dependency
 *   (database, cache, queue, external host), named by sql/dependency.ts DESTINATION.
 * Kafka consumers have a span link, not a parent: topic -> consumer edges come from DC-MAP-04.
 * The search and filters apply to the exit spans; node stats are unfiltered.
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { RAW_KIND, RAW_STATUS_ERROR } from '../constants';
import { DESTINATION, DESTINATION_SUBTYPE, DESTINATION_TYPE, rumServicesSql } from '../sql/dependency';
import { ContractQuery, Row } from './useContract';

export type DependencyType = 'db' | 'messaging' | 'external';

/** Latency percentiles, ms. */
export interface Quantiles {
  p50: number;
  p95: number;
  p99: number;
}

/** One caller -> callee relation over the range. */
export interface EdgeStat {
  source: string;
  target: string;
  /** The target is a dependency (no instrumented service answered), not a service. */
  dependency: boolean;
  depType: DependencyType;
  /** The database / broker / protocol behind a dependency (postgresql, redis, kafka, grpc, http); '' when unknown. */
  subtype?: string;
  calls: number;
  failed: number;
  /** Average latency, ms (service edges: the callee's span; dependencies: the exit span); null without a sample. */
  latencyMs: number | null;
  quantiles?: Quantiles;
}

/** What one service received over the range (every SERVER / CONSUMER span, instrumented caller or not). */
export interface NodeStat {
  service: string;
  calls: number;
  failed: number;
  latencyMs: number | null;
  quantiles?: Quantiles;
}

export interface ServiceMapData {
  edges: EdgeStat[];
  nodes: NodeStat[];
  /** Probe mode only: how much of the exit-span volume the probe could place. */
  probe?: ProbeCoverage;
}

/** Probe mode (long ranges): exit-span calls over the range, and those whose span name the probe never saw. */
export interface ProbeCoverage {
  total: number;
  unseen: number;
}

export interface ServiceMapInput {
  database: string;
  tracesTable: string;
  conditions: string[];
}

export interface ServiceMapEdgesInput extends ServiceMapInput {
  /** Keep one trace in `sampleEvery` (1 = all); counts are scaled back up by it. Exact mode only. */
  sampleEvery: number;
  /** Length of the range; above EXACT_MAX_SECONDS the probe query replaces the exact one. Unset = exact. */
  rangeSeconds?: number;
  /** Probe mode tuning (defaults PROBE_WINDOWS / PROBE_MINUTES). */
  probeWindows?: number;
  probeMinutes?: number;
}

/** Probe mode: this many windows of this many minutes, spread evenly from the range start to its end. */
const PROBE_WINDOWS = 6;
const PROBE_MINUTES = 3;

/** Sampling choices of the map (HyperDX: 1, 5, 10, 50, 100 % of traces). */
export const MAP_SAMPLE_PERCENTS = [1, 5, 10, 50, 100];
export const DEFAULT_SAMPLE_PERCENT = 10;
/** The query is allowed this long (HyperDX: 60 s). */
export const MAP_MAX_EXECUTION_SECONDS = 60;

/** A child span flushed just after the range still pairs with its exit span. */
const CHILD_MARGIN_SECONDS = 300;
const KIND_EDGE = 'edge';
const KIND_NODE = 'node';
const KIND_DEP = 'dep';
/** Probe mode: calls whose probed spans named no destination (not an exit), and calls of span names the probe never saw. */
const KIND_NONE = 'none';
const KIND_UNSEEN = 'unseen';
const QUANTILES = '0.5, 0.95, 0.99';
const NS_PER_MS = 1e6;

export function serviceMapEdgesQuery(input: ServiceMapEdgesInput): ContractQuery<ServiceMapData> {
  const sql = isProbeRange(input.rangeSeconds) ? probeEdgesSql(input) : rawEdgesSql(input);
  return { id: 'DC-MAP-01', source: 'raw', sql, map: mapStats };
}

/** Ranges up to this long run the exact join query; longer ones learn destinations from short probe windows. */
export const EXACT_MAX_SECONDS = 3 * 3600;

/** True when the range is long enough for the probe query (approximate; the sampling choice does not apply). */
export function isProbeRange(rangeSeconds: number | undefined): boolean {
  return rangeSeconds !== undefined && rangeSeconds > EXACT_MAX_SECONDS;
}

/** "One trace in N" for a percentage choice (100 -> 1, 10 -> 10, 1 -> 100); the default for anything else. */
export function sampleEveryOf(percent: number): number {
  const valid = percent > 0 && percent <= 100;
  return Math.max(1, Math.round(100 / (valid ? percent : DEFAULT_SAMPLE_PERCENT)));
}

function rawEdgesSql(input: ServiceMapEdgesInput): string {
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const n = Math.max(1, Math.floor(input.sampleEvery));
  const kinds = (...k: string[]) => k.map(quoteString).join(', ');
  const sample = n > 1 ? [`cityHash64(TraceId) % ${n} = 0`] : [];
  const serverWhere = [
    `Timestamp >= $__fromTime AND Timestamp <= $__toTime + INTERVAL ${CHILD_MARGIN_SECONDS} SECOND`,
    `SpanKind IN (${kinds(RAW_KIND.server, RAW_KIND.consumer)})`,
    ...sample,
  ];
  const clientWhere = [
    'Timestamp >= $__fromTime AND Timestamp <= $__toTime',
    `SpanKind IN (${kinds(RAW_KIND.client, RAW_KIND.producer)})`,
    `ServiceName NOT IN (${rumServicesSql(table)})`,
    ...sample,
    ...input.conditions,
  ];
  const failed = (col: string) => `countIf(${col} = ${quoteString(RAW_STATUS_ERROR)}) * ${n}`;
  return `WITH servers AS (
  SELECT TraceId, ParentSpanId, ServiceName, StatusCode, Duration, Timestamp <= $__toTime AS inRange
  FROM ${table}
  WHERE ${serverWhere.join('\n    AND ')}
), exits AS (
  SELECT TraceId, SpanId, ServiceName
  FROM ${table}
  WHERE ${clientWhere.join('\n    AND ')}
), clients AS (
  SELECT TraceId, SpanId, ServiceName, StatusCode, Duration, ${DESTINATION} AS dest,
    ${DESTINATION_TYPE} AS depType, ${DESTINATION_SUBTYPE} AS subtype
  FROM ${table}
  WHERE ${clientWhere.join('\n    AND ')}
)
SELECT if(grouping(c.ServiceName) = 1, ${quoteString(KIND_NODE)}, ${quoteString(KIND_EDGE)}) AS kind,
  c.ServiceName AS source, s.ServiceName AS target, '' AS depType, '' AS subtype,
  count() * ${n} AS calls, ${failed('s.StatusCode')} AS failed,
  avg(s.Duration) / ${NS_PER_MS} AS avgMs, quantiles(${QUANTILES})(s.Duration) AS q
FROM servers AS s LEFT JOIN exits AS c ON s.TraceId = c.TraceId AND s.ParentSpanId = c.SpanId
WHERE s.inRange AND (c.ServiceName = '' OR c.ServiceName != s.ServiceName)
GROUP BY GROUPING SETS ((s.ServiceName, c.ServiceName), (s.ServiceName))
UNION ALL
SELECT ${quoteString(KIND_DEP)} AS kind, c.ServiceName AS source, c.dest AS target, any(c.depType) AS depType, any(c.subtype) AS subtype,
  count() * ${n} AS calls, ${failed('c.StatusCode')} AS failed,
  avg(c.Duration) / ${NS_PER_MS} AS avgMs, quantiles(${QUANTILES})(c.Duration) AS q
FROM clients AS c LEFT ANTI JOIN servers AS s ON c.TraceId = s.TraceId AND c.SpanId = s.ParentSpanId
WHERE c.dest != '' AND c.dest != c.ServiceName
GROUP BY c.ServiceName, c.dest
SETTINGS max_execution_time = ${MAP_MAX_EXECUTION_SECONDS}, join_algorithm = 'auto'`;
}

/**
 * Probe mode for ranges above EXACT_MAX_SECONDS. The exact query joins every sampled span of the range
 * and reads SpanAttributes on every client span (24 h: 14-41 s, once out of memory). Here:
 *  1. routes: the exact join logic on a few short windows only, giving each caller (ServiceName,
 *     SpanName) its targets (instrumented callee, or dependency) and each target's share of the calls;
 *  2. volume: calls / errors / latency of client spans per (ServiceName, SpanName) over the whole range,
 *     no join and no attribute read (the table's ordering-key prefix), plus the nodes' own stats;
 *  3. combine: edge calls = volume x share. Latency is the exit span's (client side), quantiles are a
 *     call-weighted mean of the span names' quantiles. Span names the probe never saw are counted
 *     (`unseen`) and left out of the edges.
 * Later (production): a materialized view of exit spans with the destination precomputed replaces the probe.
 */
function probeEdgesSql(input: ServiceMapEdgesInput): string {
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const kinds = (...k: string[]) => k.map(quoteString).join(', ');
  const inRange = 'Timestamp >= $__fromTime AND Timestamp <= $__toTime';
  const windows = probeWindows(input.rangeSeconds ?? 0, input.probeWindows, input.probeMinutes);
  const exitIn = windows.map(([a, b]) => probeWindowWhere(a, b, 0)).join(' OR ');
  const serverIn = windows.map(([a, b]) => probeWindowWhere(a, b, CHILD_MARGIN_SECONDS)).join(' OR ');
  const failed = (col: string) => `countIf(${col} = ${quoteString(RAW_STATUS_ERROR)})`;
  return `WITH probeServers AS (
  SELECT TraceId, ParentSpanId, ServiceName
  FROM ${table}
  WHERE (${serverIn})
    AND SpanKind IN (${kinds(RAW_KIND.server, RAW_KIND.consumer)})
), probeExits AS (
  SELECT TraceId, SpanId, ServiceName, SpanName, ${DESTINATION} AS dest,
    ${DESTINATION_TYPE} AS depType, ${DESTINATION_SUBTYPE} AS subtype
  FROM ${table}
  WHERE (${exitIn})
    AND SpanKind IN (${kinds(RAW_KIND.client, RAW_KIND.producer)})
), probeCalls AS (
  SELECT e.ServiceName AS ServiceName, e.SpanName AS SpanName,
    multiIf(s.ServiceName != '' AND s.ServiceName != e.ServiceName, ${quoteString(KIND_EDGE)},
      s.ServiceName = '' AND e.dest != '' AND e.dest != e.ServiceName, ${quoteString(KIND_DEP)}, ${quoteString(KIND_NONE)}) AS kind,
    if(kind = ${quoteString(KIND_EDGE)}, s.ServiceName, if(kind = ${quoteString(KIND_DEP)}, e.dest, '')) AS target,
    any(e.depType) AS depType, any(e.subtype) AS subtype, count() AS n
  FROM probeExits AS e LEFT JOIN probeServers AS s ON e.TraceId = s.TraceId AND e.SpanId = s.ParentSpanId
  GROUP BY ServiceName, SpanName, kind, target
), routes AS (
  SELECT ServiceName, SpanName, kind, target, depType, subtype, n / sum(n) OVER (PARTITION BY ServiceName, SpanName) AS w
  FROM probeCalls
), volume AS (
  SELECT ServiceName, SpanName, count() AS vCalls, ${failed('StatusCode')} AS vFailed, sum(Duration) AS vDur,
    quantiles(${QUANTILES})(Duration) AS vQ
  FROM ${table}
  WHERE ${inRange}
    AND SpanKind IN (${kinds(RAW_KIND.client, RAW_KIND.producer)})
    AND ServiceName NOT IN (${rumServicesSql(table)})
    ${input.conditions.map((c) => `AND ${c}`).join('\n    ')}
  GROUP BY ServiceName, SpanName
)
SELECT multiIf(r.kind = '', ${quoteString(KIND_UNSEEN)}, r.kind) AS kind,
  if(kind IN (${kinds(KIND_EDGE, KIND_DEP)}), v.ServiceName, '') AS source,
  if(kind IN (${kinds(KIND_EDGE, KIND_DEP)}), r.target, '') AS target, any(r.depType) AS depType, any(r.subtype) AS subtype,
  sum(v.vCalls * if(r.kind = '', 1, r.w)) AS calls, sum(v.vFailed * if(r.kind = '', 1, r.w)) AS failed,
  sum(v.vDur * if(r.kind = '', 1, r.w)) / calls / ${NS_PER_MS} AS avgMs,
  [${[1, 2, 3].map((i) => `sum(v.vQ[${i}] * v.vCalls * if(r.kind = '', 1, r.w)) / calls`).join(', ')}] AS q
FROM volume AS v LEFT JOIN routes AS r ON v.ServiceName = r.ServiceName AND v.SpanName = r.SpanName
GROUP BY kind, source, target
UNION ALL
SELECT ${quoteString(KIND_NODE)} AS kind, '' AS source, ServiceName AS target, '' AS depType, '' AS subtype,
  count() AS calls, ${failed('StatusCode')} AS failed,
  avg(Duration) / ${NS_PER_MS} AS avgMs, quantiles(${QUANTILES})(Duration) AS q
FROM ${table}
WHERE ${inRange}
  AND SpanKind IN (${kinds(RAW_KIND.server, RAW_KIND.consumer)})
GROUP BY ServiceName
SETTINGS max_execution_time = ${MAP_MAX_EXECUTION_SECONDS}, join_algorithm = 'auto'`;
}

/** [start, end] offsets in seconds from the range start of `count` equal windows, first at the start, last at the end. */
export function probeWindows(
  rangeSeconds: number,
  count = PROBE_WINDOWS,
  minutes = PROBE_MINUTES
): Array<[number, number]> {
  const length = Math.min(Math.round(minutes * 60), Math.max(0, Math.floor(rangeSeconds)));
  const free = Math.max(0, Math.floor(rangeSeconds) - length);
  const n = Math.max(1, Math.floor(count));
  return Array.from({ length: n }, (_, i) => {
    const start = n === 1 ? 0 : Math.round((free * i) / (n - 1));
    return [start, start + length];
  });
}

function probeWindowWhere(start: number, end: number, marginSeconds: number): string {
  return `Timestamp >= $__fromTime + INTERVAL ${start} SECOND AND Timestamp <= $__fromTime + INTERVAL ${end + marginSeconds} SECOND`;
}

/** Rows -> edges (service -> service and dependencies) and the nodes' own stats. */
export function mapStats(rows: Row[]): ServiceMapData {
  const edges: EdgeStat[] = [];
  const nodes: NodeStat[] = [];
  const probe: ProbeCoverage = { total: 0, unseen: 0 };
  let probed = false;
  for (const r of rows) {
    const calls = Number(r.calls ?? 0);
    if (calls <= 0) {
      continue;
    }
    const kind = String(r.kind ?? '');
    if (kind === KIND_NONE || kind === KIND_UNSEEN) {
      probed = true;
      probe.total += calls;
      probe.unseen += kind === KIND_UNSEEN ? calls : 0;
      continue;
    }
    probe.total += kind === KIND_EDGE || kind === KIND_DEP ? calls : 0;
    const failed = Number(r.failed ?? 0);
    const latencyMs =
      r.avgMs === null || r.avgMs === undefined || !Number.isFinite(Number(r.avgMs)) ? null : Number(r.avgMs);
    const quantiles = quantilesOf(r.q);
    if (kind === KIND_NODE) {
      const service = String(r.target ?? '');
      if (service) {
        nodes.push({ service, calls, failed, latencyMs, quantiles });
      }
      continue;
    }
    // Edge rows: the caller (client span's service) is `source`, the callee (server span's service) `target`.
    const source = String(r.source ?? '');
    const target = String(r.target ?? '');
    if (source === '' || target === '' || source === target) {
      continue;
    }
    const dependency = kind === KIND_DEP;
    edges.push({
      source,
      target,
      dependency,
      depType: dependency ? toDependencyType(String(r.depType ?? '')) : 'external',
      subtype: dependency ? String(r.subtype ?? '') : '',
      calls,
      failed,
      latencyMs,
      quantiles,
    });
  }
  return probed ? { edges, nodes, probe } : { edges, nodes };
}

function quantilesOf(q: unknown): Quantiles | undefined {
  const [p50, p95, p99] = Array.isArray(q) ? q.map(Number) : [];
  return [p50, p95, p99].every((v) => Number.isFinite(v))
    ? { p50: p50 / NS_PER_MS, p95: p95 / NS_PER_MS, p99: p99 / NS_PER_MS }
    : undefined;
}

function toDependencyType(v: string): DependencyType {
  return v === 'db' || v === 'messaging' ? v : 'external';
}

const LANGUAGE_KEY = 'telemetry.sdk.language';
/** Services' language is read from the first and last this-many minutes of the range only (cheap probe, not every span). */
const LANGUAGE_PROBE_MINUTES = 5;
const attr = (k: string) => `SpanAttributes[${quoteString(k)}]`;

export interface ServiceLanguageInput {
  database: string;
  tracesTable: string;
}

/**
 * Service name -> `telemetry.sdk.language` (service icons). Probes the first and last minutes of
 * the range only: reading ResourceAttributes on every span of a range is the cost the dependencies
 * page already avoided (lab: 5 min probe ~0.1 s, 24 h scan ~7 s).
 */
export function serviceLanguagesQuery(input: ServiceLanguageInput): ContractQuery<Record<string, string>> {
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const probe = `INTERVAL ${LANGUAGE_PROBE_MINUTES} MINUTE`;
  const language = `ResourceAttributes[${quoteString(LANGUAGE_KEY)}]`;
  const sql = `SELECT ServiceName AS service, any(${language}) AS language
FROM ${table}
WHERE ((Timestamp >= greatest($__fromTime, $__toTime - ${probe}) AND Timestamp <= $__toTime)
    OR (Timestamp >= $__fromTime AND Timestamp < least($__toTime, $__fromTime + ${probe})))
  AND ${language} != ''
GROUP BY ServiceName`;
  return { id: 'DC-MAP-03', source: 'raw', sql, map: languageMap };
}

export function languageMap(rows: Row[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    const service = String(r.service ?? '');
    const language = String(r.language ?? '');
    if (service && language) {
      out[service] = language;
    }
  }
  return out;
}

/** What a service consumed from a topic over the range (Kafka consumers have a span link, not a parent). */
export interface ConsumerStat {
  system: string;
  topic: string;
  service: string;
  calls: number;
  failed: number;
  latencyMs: number | null;
}

export function messagingConsumersQuery(input: ServiceMapInput): ContractQuery<ConsumerStat[]> {
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const where = [
    'Timestamp >= $__fromTime AND Timestamp <= $__toTime',
    `SpanKind = ${quoteString(RAW_KIND.consumer)}`,
    `${attr('messaging.system')} != ''`,
    ...input.conditions,
  ];
  const sql = `SELECT ServiceName AS service, ${attr('messaging.system')} AS system, ${attr('messaging.destination.name')} AS topic,
  toInt64(count()) AS calls, toInt64(countIf(StatusCode = ${quoteString(RAW_STATUS_ERROR)})) AS failed, sum(Duration) / 1e6 AS sumMs
FROM ${table}
WHERE ${where.join('\n  AND ')}
GROUP BY service, system, topic`;
  return { id: 'DC-MAP-04', source: 'raw', sql, map: consumerStats };
}

export function consumerStats(rows: Row[]): ConsumerStat[] {
  return rows
    .map((r) => {
      const calls = Number(r.calls ?? 0);
      return {
        system: String(r.system ?? ''),
        topic: String(r.topic ?? ''),
        service: String(r.service ?? ''),
        calls,
        failed: Number(r.failed ?? 0),
        latencyMs: calls > 0 ? Number(r.sumMs ?? 0) / calls : null,
      };
    })
    .filter((c) => c.service !== '' && c.system !== '' && c.calls > 0);
}

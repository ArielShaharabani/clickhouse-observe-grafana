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
}

export interface ServiceMapInput {
  database: string;
  tracesTable: string;
  conditions: string[];
}

export interface ServiceMapEdgesInput extends ServiceMapInput {
  /** Keep one trace in `sampleEvery` (1 = all); counts are scaled back up by it. */
  sampleEvery: number;
}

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
const QUANTILES = '0.5, 0.95, 0.99';
const NS_PER_MS = 1e6;

export function serviceMapEdgesQuery(input: ServiceMapEdgesInput): ContractQuery<ServiceMapData> {
  return { id: 'DC-MAP-01', source: 'raw', sql: rawEdgesSql(input), map: mapStats };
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

/** Rows -> edges (service -> service and dependencies) and the nodes' own stats. */
export function mapStats(rows: Row[]): ServiceMapData {
  const edges: EdgeStat[] = [];
  const nodes: NodeStat[] = [];
  for (const r of rows) {
    const calls = Number(r.calls ?? 0);
    if (calls <= 0) {
      continue;
    }
    const kind = String(r.kind ?? '');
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
  return { edges, nodes };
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

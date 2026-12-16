/**
 * DC-MAP-01 (graph source data), re-based on the collector dataset (docs/spec/apm/rebase/
 * dependencies-map.md): the edge list of the service map.
 *
 * Source: the service graph connector (`sg`) when the request carries no condition (its series have
 * no resource or span attributes, so any search or environment needs raw spans). It is the cheap
 * path: one row per edge series instead of a self-join of every client span. Raw spans pair each
 * exit (CLIENT / PRODUCER) span with its child SERVER / CONSUMER span; an exit span with no child is
 * a dependency (database, cache, queue, external host). Kafka consumers have a span link, not a
 * parent: those edges are not drawn (deferred).
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import {
  METRICS_HISTOGRAM_TABLE,
  METRICS_SUM_TABLE,
  RAW_KIND,
  RAW_STATUS_ERROR,
  SG_ATTR,
  SG_REQUEST_CLIENT_METRIC,
  SG_REQUEST_TOTAL_METRIC,
  SG_USER_CLIENT,
  SG_VIRTUAL,
  SM_LOOKBACK_SECONDS,
} from '../constants';
import { chooseSource } from '../sql/source';
import { ContractQuery, Row } from './useContract';

export type DependencyType = 'db' | 'messaging' | 'external';

/** One caller -> callee relation over the range. */
export interface EdgeStat {
  source: string;
  target: string;
  /** The target is a dependency (no instrumented service answered), not a service. */
  dependency: boolean;
  depType: DependencyType;
  calls: number;
  failed: number;
  /** Average client-side latency, ms; null without a latency sample. */
  latencyMs: number | null;
}

export interface ServiceMapInput {
  database: string;
  tracesTable: string;
  conditions: string[];
}

/** A child span flushed just after the range still pairs with its exit span. */
const CHILD_MARGIN_SECONDS = 300;
/** Browser exit spans are not service calls (rebase: RUM exclusion). */
const RUM_LANGUAGE = 'webjs';
const LANGUAGE_KEY = 'telemetry.sdk.language';
const SEP = '\u0000';
const KIND_CALLS = 'calls';
const KIND_LATENCY = 'latency';

export function serviceMapEdgesQuery(input: ServiceMapInput): ContractQuery<EdgeStat[]> {
  const source = chooseSource({ accepts: ['sg', 'raw'], conditions: input.conditions });
  return source === 'sg'
    ? { id: 'DC-MAP-01', source, sql: sgEdgesSql(input.database), map: sgEdgeStats }
    : { id: 'DC-MAP-01', source, sql: rawEdgesSql(input), map: rawEdgeStats };
}

/**
 * Per series, the counter's growth over the range: its last value in range minus its last value
 * before it (a series born in range starts at 0; a collector restart is a new series by
 * StartTimeUnix). The delta is clamped at 0 as a guard against resets.
 */
function sgEdgesSql(database: string): string {
  const sum = `${quoteIdentifier(database)}.${quoteIdentifier(METRICS_SUM_TABLE)}`;
  const hist = `${quoteIdentifier(database)}.${quoteIdentifier(METRICS_HISTOGRAM_TABLE)}`;
  const key = (a: string) => `Attributes[${quoteString(a)}]`;
  const edgeCols = `${key(SG_ATTR.client)} AS client, ${key(SG_ATTR.server)} AS server,
    ${key(SG_ATTR.virtualNode)} AS virtualNode,
    ${key(SG_ATTR.clientDb)} AS dbSystem, ${key(SG_ATTR.clientMessaging)} AS messaging`;
  const window = `TimeUnix > $__fromTime - INTERVAL ${SM_LOOKBACK_SECONDS} SECOND AND TimeUnix <= $__toTime`;
  const delta = (expr: string) =>
    `greatest(argMaxIf(${expr}, TimeUnix, TimeUnix <= $__toTime) - argMaxIf(${expr}, TimeUnix, TimeUnix < $__fromTime), 0)`;
  return `SELECT ${quoteString(KIND_CALLS)} AS kind, client, server, virtualNode, any(dbSystem) AS dbSystem, any(messaging) AS messaging,
    sum(n) AS calls, sumIf(n, failed = 'true') AS failed, 0 AS sumSeconds
FROM (
  SELECT ${edgeCols}, ${key(SG_ATTR.failed)} AS failed, ${delta('toFloat64(Value)')} AS n
  FROM ${sum}
  WHERE MetricName = ${quoteString(SG_REQUEST_TOTAL_METRIC)} AND ${window}
  GROUP BY Attributes, StartTimeUnix
)
GROUP BY client, server, virtualNode
UNION ALL
SELECT ${quoteString(KIND_LATENCY)} AS kind, client, server, virtualNode, '' AS dbSystem, '' AS messaging,
    sum(n) AS calls, 0 AS failed, sum(secs) AS sumSeconds
FROM (
  SELECT ${edgeCols}, ${delta('toFloat64(Count)')} AS n, ${delta('Sum')} AS secs
  FROM ${hist}
  WHERE MetricName = ${quoteString(SG_REQUEST_CLIENT_METRIC)} AND ${window}
  GROUP BY Attributes, StartTimeUnix
)
GROUP BY client, server, virtualNode`;
}

/** Joins the counter rows and the latency rows of each edge; drops edges no instrumented service sent. */
export function sgEdgeStats(rows: Row[]): EdgeStat[] {
  const edges = new Map<string, EdgeStat>();
  const latency = new Map<string, { calls: number; seconds: number }>();
  for (const r of rows) {
    const source = String(r.client ?? '');
    const target = String(r.server ?? '');
    const virtualNode = String(r.virtualNode ?? '');
    // A virtual client is a request whose caller is not instrumented ("user"): no node to draw.
    if (!source || !target || source === SG_USER_CLIENT || virtualNode === SG_VIRTUAL.client || source === target) {
      continue;
    }
    const key = `${source}${SEP}${target}`;
    const calls = Number(r.calls ?? 0);
    if (r.kind === KIND_LATENCY) {
      const prev = latency.get(key);
      latency.set(key, { calls: (prev?.calls ?? 0) + calls, seconds: (prev?.seconds ?? 0) + Number(r.sumSeconds ?? 0) });
      continue;
    }
    const prev = edges.get(key);
    edges.set(key, {
      source,
      target,
      // Virtual rows (no matching server span seen) fold into the real edge when both exist.
      dependency: (prev?.dependency ?? true) && virtualNode === SG_VIRTUAL.server,
      depType: sgDependencyType(String(r.dbSystem ?? ''), String(r.messaging ?? '')),
      calls: (prev?.calls ?? 0) + calls,
      failed: (prev?.failed ?? 0) + Number(r.failed ?? 0),
      latencyMs: null,
    });
  }
  return [...edges.entries()]
    .filter(([, e]) => e.calls > 0)
    .map(([key, e]) => {
      const l = latency.get(key);
      return { ...e, latencyMs: l && l.calls > 0 ? (l.seconds / l.calls) * 1000 : null };
    });
}

function sgDependencyType(db: string, messaging: string): DependencyType {
  if (db) {
    return 'db';
  }
  return messaging ? 'messaging' : 'external';
}

function rawEdgesSql(input: ServiceMapInput): string {
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const kinds = (...k: string[]) => k.map(quoteString).join(', ');
  const exitWhere = [
    'Timestamp >= $__fromTime AND Timestamp <= $__toTime',
    `SpanKind IN (${kinds(RAW_KIND.client, RAW_KIND.producer)})`,
    `ResourceAttributes[${quoteString(LANGUAGE_KEY)}] != ${quoteString(RUM_LANGUAGE)}`,
    ...input.conditions,
  ];
  return `WITH exits AS (
  SELECT TraceId, SpanId, ServiceName AS source, StatusCode, Duration, ${RAW_DESTINATION} AS dest, ${RAW_DEPENDENCY_TYPE} AS depType
  FROM ${table}
  WHERE ${exitWhere.join('\n    AND ')}
), children AS (
  SELECT TraceId, ParentSpanId, any(ServiceName) AS callee
  FROM ${table}
  WHERE Timestamp >= $__fromTime AND Timestamp <= $__toTime + INTERVAL ${CHILD_MARGIN_SECONDS} SECOND
    AND SpanKind IN (${kinds(RAW_KIND.server, RAW_KIND.consumer)}) AND ParentSpanId != ''
  GROUP BY TraceId, ParentSpanId
)
SELECT source, if(callee != '', callee, dest) AS target, callee = '' AS dependency, any(depType) AS depType,
  toInt64(count()) AS calls, toInt64(countIf(StatusCode = ${quoteString(RAW_STATUS_ERROR)})) AS failed,
  sum(Duration) / 1e6 AS sumMs
FROM exits LEFT JOIN children ON exits.TraceId = children.TraceId AND exits.SpanId = children.ParentSpanId
WHERE target != '' AND target != source
GROUP BY source, target, dependency`;
}

export function rawEdgeStats(rows: Row[]): EdgeStat[] {
  return rows
    .map((r) => {
      const calls = Number(r.calls ?? 0);
      return {
        source: String(r.source ?? ''),
        target: String(r.target ?? ''),
        dependency: Number(r.dependency ?? 0) === 1 || r.dependency === true,
        depType: toDependencyType(String(r.depType ?? '')),
        calls,
        failed: Number(r.failed ?? 0),
        latencyMs: calls > 0 ? Number(r.sumMs ?? 0) / calls : null,
      };
    })
    .filter((e) => e.source !== '' && e.target !== '' && e.calls > 0);
}

function toDependencyType(v: string): DependencyType {
  return v === 'db' || v === 'messaging' ? v : 'external';
}

const attr = (k: string) => `SpanAttributes[${quoteString(k)}]`;

/**
 * What an exit span called, first non-empty of the SDK spellings (rebase DC-DEP-01 "Shared
 * definitions"): database, broker destination, server address, envoy cluster, URL host, peer service.
 */
const RAW_DESTINATION = `multiIf(
    ${attr('db.system')} != '', ${attr('db.system')},
    ${attr('db.system.name')} != '', ${attr('db.system.name')},
    ${attr('messaging.system')} != '', concat(${attr('messaging.system')}, '/', ${attr('messaging.destination.name')}),
    ${attr('server.address')} != '', if(${attr('server.port')} != '', concat(${attr('server.address')}, ':', ${attr('server.port')}), ${attr('server.address')}),
    ${attr('upstream_cluster')} != '', ${attr('upstream_cluster')},
    ${attr('http.url')} != '', extract(${attr('http.url')}, '^[a-z]+://([^/]+)'),
    ${attr('peer.service')})`;

const RAW_DEPENDENCY_TYPE = `multiIf(
    ${attr('db.system')} != '' OR ${attr('db.system.name')} != '', 'db',
    ${attr('messaging.system')} != '', 'messaging',
    'external')`;

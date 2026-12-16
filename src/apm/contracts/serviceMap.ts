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
import { DESTINATION_SUBTYPE } from '../sql/dependency';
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
  /** The database / broker / protocol behind a dependency (postgresql, redis, kafka, grpc, http); '' when unknown. */
  subtype?: string;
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
/** `server` names the service graph gives a call that carries a URL instead of a host (load generators). */
const URL_HOST_PATTERN = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i;
/** Services' language is read from the first and last this-many minutes of the range only (cheap probe, not every span). */
const LANGUAGE_PROBE_MINUTES = 5;
const SUBTYPE_HTTP = 'http';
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
    const rawServer = String(r.server ?? '');
    const target = hostOfUrl(rawServer);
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
    const kind = sgDependencyKind(String(r.dbSystem ?? ''), String(r.messaging ?? ''), target, target !== rawServer);
    edges.set(key, {
      source,
      target,
      // Virtual rows (no matching server span seen) fold into the real edge when both exist.
      dependency: (prev?.dependency ?? true) && virtualNode === SG_VIRTUAL.server,
      depType: kind.depType,
      subtype: kind.subtype,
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

/** `http://host:8080/path` -> `host:8080`; any other name is returned as it is. */
export function hostOfUrl(name: string): string {
  return URL_HOST_PATTERN.exec(name)?.[1] ?? name;
}

/** Name fragments that identify a backend the service graph reports without db / messaging attributes. */
const NAME_HINTS: Array<{ depType: DependencyType; subtype: string; pattern: RegExp }> = [
  { depType: 'db', subtype: 'redis', pattern: /redis/i },
  { depType: 'db', subtype: 'valkey', pattern: /valkey/i },
  { depType: 'db', subtype: 'memcached', pattern: /memcache/i },
  { depType: 'db', subtype: 'postgresql', pattern: /postgres|pgsql/i },
  { depType: 'db', subtype: 'mysql', pattern: /mysql|mariadb/i },
  { depType: 'db', subtype: 'mongodb', pattern: /mongo/i },
  { depType: 'db', subtype: 'cassandra', pattern: /cassandra/i },
  { depType: 'db', subtype: 'elasticsearch', pattern: /elasticsearch|opensearch/i },
  { depType: 'messaging', subtype: 'kafka', pattern: /kafka/i },
  { depType: 'messaging', subtype: 'rabbitmq', pattern: /rabbit/i },
  { depType: 'messaging', subtype: 'nats', pattern: /^nats/i },
  { depType: 'messaging', subtype: 'sqs', pattern: /sqs/i },
];

/**
 * The dependency type and subtype of a service graph edge: the connector's db / messaging attributes
 * first, then what the name says (the demo's `valkey-cart` carries no db attribute but is a cache,
 * which is a database), else an external http host.
 */
export function sgDependencyKind(db: string, messaging: string, name: string, fromUrl = false): { depType: DependencyType; subtype: string } {
  if (db) {
    return { depType: 'db', subtype: db };
  }
  if (messaging) {
    return { depType: 'messaging', subtype: messaging };
  }
  const hint = fromUrl ? undefined : NAME_HINTS.find((h) => h.pattern.test(name));
  return hint ? { depType: hint.depType, subtype: hint.subtype } : { depType: 'external', subtype: SUBTYPE_HTTP };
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
  SELECT TraceId, SpanId, ServiceName AS source, StatusCode, Duration, ${RAW_DESTINATION} AS dest, ${RAW_DEPENDENCY_TYPE} AS depType, ${DESTINATION_SUBTYPE} AS subtype
  FROM ${table}
  WHERE ${exitWhere.join('\n    AND ')}
), children AS (
  SELECT TraceId, ParentSpanId, any(ServiceName) AS callee
  FROM ${table}
  WHERE Timestamp >= $__fromTime AND Timestamp <= $__toTime + INTERVAL ${CHILD_MARGIN_SECONDS} SECOND
    AND SpanKind IN (${kinds(RAW_KIND.server, RAW_KIND.consumer)}) AND ParentSpanId != ''
  GROUP BY TraceId, ParentSpanId
)
SELECT source, if(callee != '', callee, dest) AS target, callee = '' AS dependency, any(depType) AS depType, any(subtype) AS subtype,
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
        subtype: String(r.subtype ?? ''),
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

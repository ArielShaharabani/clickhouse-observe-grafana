/**
 * Exit spans and their destination (DC-DEP-01, docs/spec/apm/rebase/dependencies-map.md): the raw
 * CLIENT / PRODUCER spans a service makes, named by what they call (database, queue, host or
 * another service). Spanmetrics have no destination and the service graph cannot exclude browser
 * spans or take filters, so every dependency panel reads raw spans.
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { RAW_KIND, RAW_STATUS_ERROR, RES_ATTR } from '../constants';
import { firstResourceAttr } from './raw';

/** Browser (RUM) spans are not dependencies of a backend service (DC-DEP-01). */
export const RUM_SDK_LANGUAGE = 'webjs';
/** How far past the range a callee's SERVER span is looked up (clock skew and queueing). */
export const CHILD_LOOKAHEAD_MINUTES = 5;
/** Span names per dependency page cap (DC-DEP-09 MAX_NUM_OPERATIONS). */
export const MAX_OPERATIONS = 500;
/** Samples listed on the operation page (DC-DEP-10 MAX_NUM_SPANS, lowered: the list is not paged server side). */
export const MAX_SAMPLES = 1000;

/** Span attribute keys read to name and classify a destination (old and new semconv both occur). */
const ATTR = {
  dbSystem: 'db.system',
  dbSystemName: 'db.system.name',
  messagingSystem: 'messaging.system',
  messagingDestination: 'messaging.destination.name',
  rpcSystem: 'rpc.system',
  serverAddress: 'server.address',
  serverPort: 'server.port',
  upstreamCluster: 'upstream_cluster',
  httpUrl: 'http.url',
  peerService: 'peer.service',
} as const;

export interface ExitSpanInput {
  database: string;
  tracesTable: string;
  /** Search bar, pills and environment, compiled (ApmContext.conditions). */
  conditions: string[];
  /** More conditions on the exit span (a service, a destination, a span name...). */
  extra?: string[];
  /** Join the callee: the service whose SERVER / CONSUMER span is the exit span's child. */
  withCallee?: boolean;
  /** Extra columns to select from the exit span (`SpanName`, `Timestamp`...). */
  columns?: string[];
}

const attr = (key: string) => `SpanAttributes[${quoteString(key)}]`;

/** The destination a client / producer span calls; '' when it names none (not an exit span). */
export const DESTINATION = `multiIf(
    ${attr(ATTR.dbSystem)} != '', ${attr(ATTR.dbSystem)},
    ${attr(ATTR.dbSystemName)} != '', ${attr(ATTR.dbSystemName)},
    ${attr(ATTR.messagingSystem)} != '', if(${attr(ATTR.messagingDestination)} != '', concat(${attr(ATTR.messagingSystem)}, '/', ${attr(ATTR.messagingDestination)}), ${attr(ATTR.messagingSystem)}),
    ${attr(ATTR.serverAddress)} != '', if(${attr(ATTR.serverPort)} != '', concat(${attr(ATTR.serverAddress)}, ':', ${attr(ATTR.serverPort)}), ${attr(ATTR.serverAddress)}),
    ${attr(ATTR.upstreamCluster)} != '', ${attr(ATTR.upstreamCluster)},
    ${attr(ATTR.httpUrl)} != '', extract(${attr(ATTR.httpUrl)}, '^[a-z]+://([^/]+)'),
    ${attr(ATTR.peerService)})`;

/** Kibana's span.type: db, messaging or external. */
export const DESTINATION_TYPE = `multiIf(
    ${attr(ATTR.dbSystem)} != '' OR ${attr(ATTR.dbSystemName)} != '', 'db',
    ${attr(ATTR.messagingSystem)} != '', 'messaging',
    'external')`;

/** Kibana's span.subtype: the database or broker, or grpc / http for external calls. */
export const DESTINATION_SUBTYPE = `multiIf(
    ${attr(ATTR.dbSystem)} != '', ${attr(ATTR.dbSystem)},
    ${attr(ATTR.dbSystemName)} != '', ${attr(ATTR.dbSystemName)},
    ${attr(ATTR.messagingSystem)} != '', ${attr(ATTR.messagingSystem)},
    ${attr(ATTR.rpcSystem)} != '', 'grpc',
    'http')`;

/**
 * A subquery with one row per exit span: service, spanId, dep, dtype, dsub, us (duration, μs),
 * failed (0 / 1), and optionally callee plus the requested raw columns.
 */
export function exitSpansSql(input: ExitSpanInput): string {
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const lookahead = `$__toTime + INTERVAL ${CHILD_LOOKAHEAD_MINUTES} MINUTE`;
  const where = [
    'Timestamp >= $__fromTime AND Timestamp <= $__toTime',
    `SpanKind IN (${quoteString(RAW_KIND.client)}, ${quoteString(RAW_KIND.producer)})`,
    `${firstResourceAttr(RES_ATTR.language)} != ${quoteString(RUM_SDK_LANGUAGE)}`,
    'dep != \'\'',
    ...input.conditions,
    ...(input.extra ?? []),
  ];
  const extra = (input.columns ?? []).map((c) => `, ${c}`).join('');
  const exit = `SELECT ServiceName AS service, SpanId AS spanId, ${DESTINATION} AS dep,
    ${DESTINATION_TYPE} AS dtype, ${DESTINATION_SUBTYPE} AS dsub,
    Duration / 1000 AS us, toUInt8(StatusCode = ${quoteString(RAW_STATUS_ERROR)}) AS failed${extra}
  FROM ${table}
  WHERE ${where.join('\n    AND ')}`;
  if (!input.withCallee) {
    return exit;
  }
  const consumers = `${quoteString(RAW_KIND.server)}, ${quoteString(RAW_KIND.consumer)}`;
  const child = `SELECT ParentSpanId, any(ServiceName) AS callee
  FROM ${table}
  WHERE SpanKind IN (${consumers}) AND ParentSpanId != ''
    AND Timestamp >= $__fromTime AND Timestamp <= ${lookahead}
  GROUP BY ParentSpanId`;
  return `SELECT e.*, c.callee AS callee FROM (${exit}) AS e LEFT JOIN (${child}) AS c ON c.ParentSpanId = e.spanId`;
}

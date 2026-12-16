/**
 * Traces list (feature 16, top-level Traces page; behaviour-transactions-traces.md APM-TRACES-01,
 * contract DC-INV-03, re-based in docs/spec/apm/rebase/global-inventory.md).
 *
 * Root spans (`ParentSpanId = ''`) grouped by originating service + name. Raw spans only:
 * spanmetrics carry no parent id, so the root predicate cannot be applied there. Impact is
 * min-max normalised over the groups' total time (DC-SHARED-06, unlike the overview's share).
 */
import { quoteIdentifier } from '../../sql/queryBuilder';
import { RES_ATTR } from '../constants';
import { firstResourceAttr, RAW_DURATION_MS, RAW_FAILED, RAW_TRANSACTION_TYPE } from '../sql/raw';
import { ContractQuery, Row } from './useContract';

export interface TracesInput {
  database: string;
  tracesTable: string;
  /** Search bar, pills and environment, compiled (ApmContext.conditions). */
  conditions: string[];
  /** Range length; traces per minute is per minute of it. */
  rangeSeconds: number;
}

export interface TraceGroup {
  service: string;
  name: string;
  /** Type of the latest root span of the group (request, messaging, unknown). */
  transactionType: string;
  /** `telemetry.sdk.language` of the originating service, '' when unset. */
  language: string;
  /** `process.runtime.name`, '' when unset; the icon falls back to it. */
  runtime: string;
  avgMs: number | null;
  /** Traces per minute over the whole range. */
  tpm: number;
  failureRate: number | null;
  /** 0..100, min-max normalised total time (one group = 0, as Kibana). */
  impact: number;
  traces: number;
}

/** Kibana's composite size: more groups are cut silently. */
export const MAX_TRACE_GROUPS = 10_000;

export function tracesListQuery(input: TracesInput): ContractQuery<TraceGroup[]> {
  const where = ["ParentSpanId = ''", 'Timestamp >= $__fromTime AND Timestamp <= $__toTime', ...input.conditions];
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const whereSql = where.join('\n    AND ');
  // Two phases (24 h on the lab: 4.9 s -> 1.3 s): the groups' counts and latest root timestamp read
  // no attribute maps; type, language and runtime come from the latest root rows only, which the
  // ordering key (ServiceName, SpanName, toDateTime(Timestamp)) finds without a scan.
  return {
    id: 'DC-INV-03',
    source: 'raw',
    sql: `WITH groups AS (
  SELECT ServiceName, SpanName, count() AS traces, countIf(${RAW_FAILED}) AS failures,
         sum(${RAW_DURATION_MS}) AS sumMs, max(Timestamp) AS lastTs
  FROM ${table}
  WHERE ${whereSql}
  GROUP BY ServiceName, SpanName
  ORDER BY sumMs DESC
  LIMIT ${MAX_TRACE_GROUPS})
SELECT g.ServiceName AS service, g.SpanName AS name, a.ttype AS ttype, a.language AS language, a.runtime AS runtime,
       g.traces AS traces, g.failures AS failures, g.sumMs AS sumMs
FROM groups AS g
LEFT JOIN (
  SELECT ServiceName, SpanName,
         argMax(${RAW_TRANSACTION_TYPE}, Timestamp) AS ttype,
         argMax(${firstResourceAttr(RES_ATTR.language)}, Timestamp) AS language,
         argMax(${firstResourceAttr(RES_ATTR.runtime)}, Timestamp) AS runtime
  FROM ${table}
  WHERE ${whereSql}
    AND (ServiceName, SpanName, toDateTime(Timestamp)) IN (SELECT ServiceName, SpanName, toDateTime(lastTs) FROM groups)
  GROUP BY ServiceName, SpanName) AS a ON a.ServiceName = g.ServiceName AND a.SpanName = g.SpanName
ORDER BY sumMs DESC`,
    map: (rows) => toTraceGroups(rows, input.rangeSeconds),
  };
}

/** Rows -> groups with per-minute rates and min-max impact. */
export function toTraceGroups(rows: Row[], rangeSeconds: number): TraceGroup[] {
  const sums = rows.map((r) => Number(r.sumMs ?? 0));
  const lo = Math.min(...sums);
  const hi = Math.max(...sums);
  const minutes = rangeSeconds / 60;
  return rows.map((r, i) => {
    const traces = Number(r.traces ?? 0);
    return {
      service: String(r.service ?? ''),
      name: String(r.name ?? ''),
      transactionType: String(r.ttype ?? '') || 'unknown',
      language: String(r.language ?? ''),
      runtime: String(r.runtime ?? ''),
      avgMs: traces > 0 ? sums[i] / traces : null,
      tpm: minutes > 0 ? traces / minutes : 0,
      failureRate: traces > 0 ? Number(r.failures ?? 0) / traces : null,
      impact: hi > lo ? ((sums[i] - lo) / (hi - lo)) * 100 : 0,
      traces,
    };
  });
}

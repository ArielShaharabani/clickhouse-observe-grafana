/**
 * Dependencies inventory, service Dependencies tab and their sparklines / time-spent series
 * (DC-DEP-01..05, docs/spec/apm/rebase/dependencies-map.md). Source: raw exit spans, joined to
 * their child SERVER span to tell a service from a backend (sql/dependency.ts).
 *
 * The inventory lists backends only: a destination with any child span is an instrumented service
 * and is dropped (Kibana's rule). The service tab keeps services, named by the callee.
 */
import { quoteString } from '../../sql/queryBuilder';
import { destinationIn, exitSpansSql } from '../sql/dependency';
import { toMillis } from './rows';
import { ContractQuery, Row } from './useContract';

export interface DependencyInput {
  database: string;
  tracesTable: string;
  /** Search bar, pills and environment, compiled (ApmContext.conditions). */
  conditions: string[];
  /** Range length; throughput is per minute of it. */
  rangeSeconds: number;
}

export interface DependencyRow {
  /** Display name: the callee for an instrumented service, else the destination (`postgresql`). */
  name: string;
  /** Raw destinations merged into this row (`172.26.0.4:7001` and `currency:7001` -> `currency`). */
  destinations: string[];
  /** The destination is an instrumented service (links to its overview). */
  isService: boolean;
  /** Kibana's span.type / span.subtype (db / postgresql, external / http...). */
  type: string;
  subtype: string;
  calls: number;
  failures: number;
  /** Total time spent in the dependency, ms. */
  totalMs: number;
  latencyMs: number | null;
  /** Calls per minute. */
  throughput: number;
  failureRate: number | null;
  /** Min-max normalised `latency x throughput`, 0..100 (DC-DEP-01 step 5). */
  impact: number;
}

export interface SeriesPoint {
  time: number;
  calls: number;
  failures: number;
  totalMs: number;
}

/** What a series list is keyed by: the dependency, the calling service or the span name. */
export type SeriesKey = 'dependency' | 'service' | 'span';

/** Dependencies the contracts ask for at most; the tables page client-side (Kibana: 1500). */
export const MAX_DEPENDENCIES = 1500;

/** DC-DEP-02: every backend the services call, with impact over the returned set. */
export function dependencyInventoryQuery(input: DependencyInput): ContractQuery<DependencyRow[]> {
  const exit = exitSpansSql({ ...input, withCallee: true });
  return {
    id: 'DC-DEP-02',
    source: 'raw',
    sql: `SELECT ${GROUP_COLUMNS}
FROM (${exit})
GROUP BY dep
HAVING countIf(callee != '') = 0
ORDER BY sumUs DESC
LIMIT ${MAX_DEPENDENCIES}`,
    map: (rows) => withImpact(rows.map((r) => toRow(r, input.rangeSeconds))),
  };
}

/** DC-DEP-04: what one service calls, instrumented services included (named by callee). */
export function serviceDependenciesQuery(input: DependencyInput & { service: string }): ContractQuery<DependencyRow[]> {
  const exit = exitSpansSql({ ...input, extra: [`ServiceName = ${quoteString(input.service)}`], withCallee: true });
  return {
    id: 'DC-DEP-04',
    source: 'raw',
    sql: `SELECT ${GROUP_COLUMNS}
FROM (${exit})
GROUP BY dep
ORDER BY sumUs DESC
LIMIT ${MAX_DEPENDENCIES}`,
    map: (rows) =>
      withImpact(
        collapseByName(
          rows.map((r) => toRow(r, input.rangeSeconds)),
          input.rangeSeconds
        )
      ),
  };
}

export interface SeriesInput {
  database: string;
  tracesTable: string;
  conditions: string[];
  bucketSeconds: number;
  by: SeriesKey;
  /** `service` limits to one caller, `destinations` to raw destinations, `spanName` to one operation. */
  scope: {
    service?: string;
    destinations?: string[];
    spanName?: string;
    /** Also match map / service graph names of a backend (dependency detail). */ aliases?: boolean;
  };
  /** Only these series (by the `by` value), e.g. the table's current page. */
  keys?: string[];
}

/**
 * DC-DEP-03 / 05 / 08 / 09: per-bucket series, one list per `by` value. Sparklines of the tables
 * (about 20 buckets) and the stacked "Time spent by dependency" chart (100) are the same query.
 */
export function dependencySeriesQuery(input: SeriesInput): ContractQuery<Map<string, SeriesPoint[]>> {
  const { scope } = input;
  const extra = [
    ...(scope.service ? [`ServiceName = ${quoteString(scope.service)}`] : []),
    ...(scope.destinations ? [scope.aliases ? destinationIn(scope.destinations) : `dep IN (${quoteList(scope.destinations)})`] : []),
    ...(scope.spanName ? [`SpanName = ${quoteString(scope.spanName)}`] : []),
  ];
  const exit = exitSpansSql({ ...input, extra, columns: ['Timestamp AS ts', 'SpanName AS spanName'] });
  const key = { dependency: 'dep', service: 'service', span: 'spanName' }[input.by];
  const keys = input.keys ? `WHERE ${key} IN (${quoteList(input.keys)})` : '';
  return {
    id: 'DC-DEP-03',
    source: 'raw',
    sql: `SELECT ${key} AS k, toStartOfInterval(ts, INTERVAL ${Math.round(input.bucketSeconds)} SECOND) AS bucket,
    toInt64(count()) AS calls, toInt64(sum(failed)) AS failures, sum(us) AS sumUs
FROM (${exit})
${keys}
GROUP BY k, bucket
ORDER BY bucket`,
    map: groupSeries,
  };
}

const GROUP_COLUMNS = `dep, any(dtype) AS dtype, any(dsub) AS dsub,
    toInt64(count()) AS calls, toInt64(sum(failed)) AS failures, sum(us) AS sumUs,
    anyIf(callee, callee != '') AS calleeName`;

/** Latency (ms), throughput and failure rate from the three counters (DC-DEP-01 step 4). */
export function dependencyStats(calls: number, failures: number, sumUs: number, minutes: number) {
  return {
    latencyMs: calls > 0 ? sumUs / calls / 1000 : null,
    throughput: minutes > 0 ? calls / minutes : 0,
    failureRate: calls > 0 ? failures / calls : null,
  };
}

/** Impact = (s - min) / (max - min) x 100 over `s = latency x throughput`; one row (or all equal) is 0. */
export function withImpact<T extends { latencyMs: number | null; throughput: number; impact: number }>(rows: T[]): T[] {
  const s = rows.map((r) => (r.latencyMs ?? 0) * r.throughput);
  const min = Math.min(...s);
  const max = Math.max(...s);
  return rows.map((r, i) => ({ ...r, impact: max > min ? ((s[i] - min) / (max - min)) * 100 : 0 }));
}

/** Rows that share a display name (several addresses of one service) become one. */
export function collapseByName(rows: DependencyRow[], rangeSeconds: number): DependencyRow[] {
  const byName = new Map<string, DependencyRow>();
  for (const r of rows) {
    const prev = byName.get(r.name);
    if (!prev) {
      byName.set(r.name, r);
      continue;
    }
    const calls = prev.calls + r.calls;
    const failures = prev.failures + r.failures;
    const totalMs = prev.totalMs + r.totalMs;
    byName.set(r.name, {
      ...prev,
      destinations: [...prev.destinations, ...r.destinations],
      calls,
      failures,
      totalMs,
      ...dependencyStats(calls, failures, totalMs * 1000, rangeSeconds / 60),
    });
  }
  return [...byName.values()];
}

/** Series whose keys map to one display name become one list (buckets summed). */
export function mergeSeries(series: Map<string, SeriesPoint[]>, nameOf: (key: string) => string): Map<string, SeriesPoint[]> {
  const out = new Map<string, Map<number, SeriesPoint>>();
  for (const [key, points] of series) {
    const name = nameOf(key);
    const byTime = out.get(name) ?? new Map<number, SeriesPoint>();
    for (const p of points) {
      const prev = byTime.get(p.time);
      byTime.set(
        p.time,
        prev
          ? {
              time: p.time,
              calls: prev.calls + p.calls,
              failures: prev.failures + p.failures,
              totalMs: prev.totalMs + p.totalMs,
            }
          : p
      );
    }
    out.set(name, byTime);
  }
  return new Map([...out].map(([name, byTime]) => [name, [...byTime.values()].sort((a, b) => a.time - b.time)]));
}

function toRow(r: Row, rangeSeconds: number): DependencyRow {
  const calls = Number(r.calls ?? 0);
  const failures = Number(r.failures ?? 0);
  const sumUs = Number(r.sumUs ?? 0);
  const callee = String(r.calleeName ?? '');
  const dep = String(r.dep ?? '');
  return {
    name: callee || dep,
    destinations: [dep],
    isService: callee !== '',
    type: String(r.dtype ?? ''),
    subtype: String(r.dsub ?? ''),
    calls,
    failures,
    totalMs: sumUs / 1000,
    ...dependencyStats(calls, failures, sumUs, rangeSeconds / 60),
    impact: 0,
  };
}

function groupSeries(rows: Row[]): Map<string, SeriesPoint[]> {
  const out = new Map<string, SeriesPoint[]>();
  for (const r of rows) {
    const key = String(r.k ?? '');
    const point: SeriesPoint = {
      time: toMillis(r.bucket),
      calls: Number(r.calls ?? 0),
      failures: Number(r.failures ?? 0),
      totalMs: Number(r.sumUs ?? 0) / 1000,
    };
    out.set(key, [...(out.get(key) ?? []), point]);
  }
  return out;
}

function quoteList(values: string[]): string {
  return values.map(quoteString).join(', ') || "''";
}

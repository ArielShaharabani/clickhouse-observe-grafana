/**
 * DC-INV-01 (service inventory table) and DC-INV-02 (its sparklines), re-based on the collector
 * dataset (docs/spec/apm/rebase/global-inventory.md).
 *
 * Source: spanmetrics for SERVER / CONSUMER spans, plus raw spans for root spans of other kinds
 * (browser, load generator, consumers reached by link): spanmetrics cannot tell a root span, and
 * those services would vanish. Conditions that need span fields move everything to raw spans.
 *
 * Kibana shows one transaction type per service: `request` when the service has any, else the type
 * with most transactions; every number in the row is for that type.
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { RES_ATTR, SM_ATTR, SM_KIND } from '../constants';
import { firstResourceAttr, RAW_DURATION_MS, RAW_FAILED, RAW_NON_SM_ROOT, RAW_TRANSACTION, RAW_TRANSACTION_TYPE } from '../sql/raw';
import { chooseSource } from '../sql/source';
import { SM_AGGREGATES, smBucket, smDeltaSql, smInRange } from '../sql/spanmetrics';
import { toMillis } from './rows';
import { ContractQuery, Row } from './useContract';

export interface InventoryInput {
  database: string;
  tracesTable: string;
  /** Search bar, pills and environment, compiled (ApmContext.conditions). */
  conditions: string[];
  /** Range length; throughput is per minute of it. */
  rangeSeconds: number;
}

export interface ServiceRow {
  service: string;
  transactionType: string;
  /** Average transaction duration, ms; null when no transactions. */
  latencyMs: number | null;
  /** Transactions per minute. */
  throughput: number;
  /** Failed / all transactions, 0..1; null when no transactions. */
  failureRate: number | null;
  /** `telemetry.sdk.language`, '' when the SDK sets none. */
  language: string;
  environments: string[];
}

export interface SparkPoint {
  time: number;
  latencyMs: number | null;
  throughput: number;
  failureRate: number | null;
}

/** Transaction types Kibana prefers as a service's main type (request-like first). */
const PREFERRED_TYPES = ['request', 'page-load', 'mobile'];

export function serviceInventoryQuery(input: InventoryInput): ContractQuery<ServiceRow[]> {
  const source = chooseSource({ accepts: ['sm', 'raw'], conditions: input.conditions });
  return {
    id: 'DC-INV-01',
    source,
    sql: source === 'sm' ? smInventorySql(input) : rawInventorySql(input, RAW_TRANSACTION),
    map: (rows) => pickMainTypes(rows.map(toGroup)).map((g) => toServiceRow(g, input.rangeSeconds)),
  };
}

/**
 * Per-service, per-type series over `bucketSeconds` buckets. `types` maps each service to the type
 * its table row shows, so a sparkline draws the same transactions as its row.
 */
export function serviceSparklinesQuery(
  input: InventoryInput & { bucketSeconds: number; services: string[] }
): ContractQuery<Map<string, SparkPoint[]>> {
  const source = chooseSource({ accepts: ['sm', 'raw'], conditions: input.conditions, bucketSeconds: input.bucketSeconds });
  const scoped = [...input.conditions, `ServiceName IN (${input.services.map(quoteString).join(', ') || "''"})`];
  const scopedInput = { ...input, conditions: scoped };
  const sql =
    source === 'sm'
      ? smInventorySql(scopedInput, input.bucketSeconds)
      : rawInventorySql(scopedInput, RAW_TRANSACTION, input.bucketSeconds);
  return {
    id: 'DC-INV-02',
    source,
    sql,
    map: (rows) => toSparklines(rows.map(toGroup), input.bucketSeconds),
  };
}

/** Spanmetrics groups (SERVER -> request, CONSUMER -> messaging) + raw roots of other kinds. */
function smInventorySql(input: InventoryInput, bucketSeconds?: number): string {
  const delta = smDeltaSql({ database: input.database, conditions: input.conditions, transactionsOnly: true });
  const smType = `if(Attributes[${quoteString(SM_ATTR.spanKind)}] = ${quoteString(SM_KIND.consumer)}, 'messaging', 'request')`;
  const bucketCol = bucketSeconds ? `, ${smBucket(bucketSeconds)} AS bucket` : '';
  const sm = `SELECT ServiceName AS service, ${smType} AS ttype${bucketCol},
    ${SM_AGGREGATES},
    any(${firstResourceAttr(RES_ATTR.language)}) AS language,
    groupUniqArray(${firstResourceAttr(RES_ATTR.environment)}) AS environments
  FROM (${delta})
  WHERE ${smInRange()}
  GROUP BY service, ttype${bucketSeconds ? ', bucket' : ''}`;
  return `SELECT service, ttype${bucketSeconds ? ', bucket' : ''}, calls, failures, sumMs, language, environments FROM (${sm})
UNION ALL
${rawInventorySql(input, RAW_NON_SM_ROOT, bucketSeconds)}`;
}

function rawInventorySql(input: InventoryInput, scope: string, bucketSeconds?: number): string {
  const table = `${quoteIdentifier(input.database)}.${quoteIdentifier(input.tracesTable)}`;
  const where = ['Timestamp >= $__fromTime AND Timestamp <= $__toTime', scope, ...input.conditions];
  const bucketCol = bucketSeconds
    ? `, toStartOfInterval(Timestamp, INTERVAL ${Math.round(bucketSeconds)} SECOND) AS bucket`
    : '';
  return `SELECT ServiceName AS service, ${RAW_TRANSACTION_TYPE} AS ttype${bucketCol},
    toInt64(count()) AS calls,
    toInt64(countIf(${RAW_FAILED})) AS failures,
    sum(${RAW_DURATION_MS}) AS sumMs,
    any(${firstResourceAttr(RES_ATTR.language)}) AS language,
    groupUniqArray(${firstResourceAttr(RES_ATTR.environment)}) AS environments
  FROM ${table}
  WHERE ${where.join('\n    AND ')}
  GROUP BY service, ttype${bucketSeconds ? ', bucket' : ''}`;
}

interface Group {
  service: string;
  type: string;
  bucket?: number;
  calls: number;
  failures: number;
  sumMs: number;
  language: string;
  environments: string[];
}

function toGroup(r: Row): Group {
  return {
    service: String(r.service ?? ''),
    type: String(r.ttype ?? 'unknown'),
    bucket: r.bucket === undefined ? undefined : toMillis(r.bucket),
    calls: Number(r.calls ?? 0),
    failures: Number(r.failures ?? 0),
    sumMs: Number(r.sumMs ?? 0),
    language: String(r.language ?? ''),
    environments: Array.isArray(r.environments) ? r.environments.map(String) : [],
  };
}

/** One group per service: its main type, with the spanmetrics and raw-root parts of that type summed. */
export function pickMainTypes(groups: Group[]): Group[] {
  const byService = new Map<string, Map<string, Group>>();
  for (const g of groups) {
    const types = byService.get(g.service) ?? new Map<string, Group>();
    const prev = types.get(g.type);
    types.set(g.type, prev ? mergeGroups(prev, g) : { ...g });
    byService.set(g.service, types);
  }
  return [...byService.values()].map((types) => mainType([...types.values()]));
}

function mainType(types: Group[]): Group {
  const preferred = types.filter((t) => PREFERRED_TYPES.includes(t.type) && t.calls > 0);
  const pool = preferred.length > 0 ? preferred : types;
  return pool.reduce((best, t) => (t.calls > best.calls ? t : best));
}

function mergeGroups(a: Group, b: Group): Group {
  return {
    ...a,
    calls: a.calls + b.calls,
    failures: a.failures + b.failures,
    sumMs: a.sumMs + b.sumMs,
    language: a.language || b.language,
    environments: [...new Set([...a.environments, ...b.environments])],
  };
}

function toServiceRow(g: Group, rangeSeconds: number): ServiceRow {
  return {
    service: g.service,
    transactionType: g.type,
    latencyMs: g.calls > 0 ? g.sumMs / g.calls : null,
    throughput: rangeSeconds > 0 ? g.calls / (rangeSeconds / 60) : 0,
    failureRate: g.calls > 0 ? g.failures / g.calls : null,
    language: g.language,
    environments: g.environments.filter((e) => e !== ''),
  };
}

function toSparklines(groups: Group[], bucketSeconds: number): Map<string, SparkPoint[]> {
  // The main type per service over the whole range, then that type's buckets.
  const totals = pickMainTypes(groups.map((g) => ({ ...g, bucket: undefined })));
  const out = new Map<string, SparkPoint[]>();
  for (const main of totals) {
    const byBucket = new Map<number, Group>();
    for (const g of groups) {
      if (g.service !== main.service || g.type !== main.type || g.bucket === undefined) {
        continue;
      }
      const prev = byBucket.get(g.bucket);
      byBucket.set(g.bucket, prev ? mergeGroups(prev, g) : g);
    }
    out.set(
      main.service,
      [...byBucket.values()]
        .sort((a, b) => (a.bucket ?? 0) - (b.bucket ?? 0))
        .map((g) => ({
          time: g.bucket ?? 0,
          latencyMs: g.calls > 0 ? g.sumMs / g.calls : null,
          throughput: g.calls / (bucketSeconds / 60),
          failureRate: g.calls > 0 ? g.failures / g.calls : null,
        }))
    );
  }
  return out;
}

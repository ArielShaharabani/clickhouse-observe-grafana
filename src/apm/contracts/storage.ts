/**
 * Storage explorer queries (decision P6: built from ClickHouse system tables). All read
 * `system.parts` / `system.columns` / `system.tables` (the ClickHouse user needs read access to them)
 * except the per-service count, which scans only the traces table's ServiceName column.
 * Measured on the lab (22 M spans, 3 days): parts 0.17 s, daily 0.02 s, ttl 0.02 s, columns 0.01 s,
 * services 0.15-0.5 s, trend 2.1 s (so the trend runs on demand).
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { LOGS_TABLE, METRICS_TABLE_PREFIX } from '../constants';
import { buildTrend, DailyIngest, parseTtlSeconds, partitionDay, ServiceTrend, TableStats } from '../storage';
import { ContractQuery } from './useContract';

const MAX_PARTITION_ROWS = 20_000;
const MAX_SERVICES = 2_000;
const TOP_COLUMNS = 10;

export type TableParts = Omit<TableStats, 'ttlSeconds'>;

export interface ColumnStats {
  name: string;
  type: string;
  compressedBytes: number;
  uncompressedBytes: number;
}

/** One row per APM table: rows, parts, bytes, oldest and newest data. */
export function tablesQuery(database: string, tracesTable: string): ContractQuery<TableParts[]> {
  return {
    id: 'DC-STORAGE-01',
    source: 'raw',
    sql: `SELECT table, sum(rows) AS rows, count() AS parts, sum(bytes_on_disk) AS bytes_on_disk,
  sum(data_compressed_bytes) AS compressed, sum(data_uncompressed_bytes) AS uncompressed,
  toUnixTimestamp(min(min_time)) AS oldest, toUnixTimestamp(max(max_time)) AS newest
FROM system.parts
WHERE active AND database = ${quoteString(database)} AND ${apmTables('table', tracesTable)}
GROUP BY table
ORDER BY bytes_on_disk DESC`,
    map: (rows) =>
      rows.map((r) => ({
        table: String(r.table),
        rows: num(r.rows),
        parts: num(r.parts),
        bytesOnDisk: num(r.bytes_on_disk),
        compressedBytes: num(r.compressed),
        uncompressedBytes: num(r.uncompressed),
        oldest: timeOrNull(r.oldest),
        newest: timeOrNull(r.newest),
      })),
  };
}

/** Rows and bytes per day: the exporter tables are partitioned by date, one partition a day. */
export function dailyQuery(database: string, tracesTable: string): ContractQuery<DailyIngest[]> {
  return {
    id: 'DC-STORAGE-02',
    source: 'raw',
    sql: `SELECT toString(partition) AS partition, sum(rows) AS rows, sum(bytes_on_disk) AS bytes
FROM system.parts
WHERE active AND database = ${quoteString(database)} AND ${apmTables('table', tracesTable)}
GROUP BY partition
ORDER BY partition
LIMIT ${MAX_PARTITION_ROWS}`,
    map: (rows) =>
      rows.flatMap((r) => {
        const day = partitionDay(String(r.partition));
        return day ? [{ day, rows: num(r.rows), bytes: num(r.bytes) }] : [];
      }),
  };
}

/** Retention per table: the TTL clause of each table's engine definition. */
export function ttlQuery(database: string, tracesTable: string): ContractQuery<Map<string, number | null>> {
  return {
    id: 'DC-STORAGE-03',
    source: 'raw',
    sql: `SELECT name, engine_full
FROM system.tables
WHERE database = ${quoteString(database)} AND ${apmTables('name', tracesTable)}`,
    map: (rows) => new Map(rows.map((r) => [String(r.name), parseTtlSeconds(String(r.engine_full ?? ''))])),
  };
}

/** The traces table's largest columns on disk. */
export function columnsQuery(database: string, tracesTable: string): ContractQuery<ColumnStats[]> {
  return {
    id: 'DC-STORAGE-04',
    source: 'raw',
    sql: `SELECT name, type, data_compressed_bytes AS compressed, data_uncompressed_bytes AS uncompressed
FROM system.columns
WHERE database = ${quoteString(database)} AND table = ${quoteString(tracesTable)}
ORDER BY compressed DESC
LIMIT ${TOP_COLUMNS}`,
    map: (rows) =>
      rows.map((r) => ({
        name: String(r.name),
        type: String(r.type),
        compressedBytes: num(r.compressed),
        uncompressedBytes: num(r.uncompressed),
      })),
  };
}

/** Spans per service over everything stored: reads only the sort key's first column. */
export function serviceCountsQuery(
  database: string,
  tracesTable: string
): ContractQuery<Array<{ service: string; rows: number }>> {
  return {
    id: 'DC-STORAGE-05',
    source: 'raw',
    sql: `SELECT ServiceName AS service, count() AS rows
FROM ${quoteIdentifier(database)}.${quoteIdentifier(tracesTable)}
GROUP BY service
ORDER BY rows DESC
LIMIT ${MAX_SERVICES}
SETTINGS optimize_aggregation_in_order = 1`,
    map: (rows) => rows.map((r) => ({ service: String(r.service), rows: num(r.rows) })),
  };
}

/** Spans per service and day (the sparkline); `_partition_id` avoids reading the timestamp column. */
export function serviceTrendQuery(database: string, tracesTable: string): ContractQuery<ServiceTrend> {
  return {
    id: 'DC-STORAGE-06',
    source: 'raw',
    sql: `SELECT ServiceName AS service, _partition_id AS partition, count() AS rows
FROM ${quoteIdentifier(database)}.${quoteIdentifier(tracesTable)}
GROUP BY service, partition
ORDER BY service, partition
LIMIT ${MAX_PARTITION_ROWS}
SETTINGS optimize_aggregation_in_order = 1`,
    map: (rows) =>
      buildTrend(
        rows.flatMap((r) => {
          const day = partitionDay(String(r.partition));
          return day ? [{ service: String(r.service), day, rows: num(r.rows) }] : [];
        })
      ),
  };
}

/** The APM tables: traces, logs and every metrics table of the exporter. */
function apmTables(column: string, tracesTable: string): string {
  const named = `${column} IN (${quoteString(tracesTable)}, ${quoteString(LOGS_TABLE)})`;
  return `(${named} OR startsWith(${column}, ${quoteString(METRICS_TABLE_PREFIX)}))`;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Unix seconds, or null when ClickHouse has none (a table not partitioned by time reports 0). */
function timeOrNull(v: unknown): number | null {
  const n = num(v);
  return n > 0 ? n : null;
}

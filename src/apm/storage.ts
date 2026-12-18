/**
 * Pure maths and parsers of the Storage explorer (Kibana's APM Storage explorer, rebuilt from
 * ClickHouse system tables): compression, TTL parsing, daily ingest, estimated sizes. The page and the
 * queries (contracts/storage.ts) only call these.
 */
import { NOT_AVAILABLE } from './format';

const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_HOUR = 3600;
const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
const BYTES_PER_UNIT = 1024;
/** Whole numbers from this size up, one decimal below. */
const WHOLE_NUMBER_FROM = 100;
const TTL_UNIT_SECONDS: Record<string, number> = {
  second: 1,
  minute: 60,
  hour: SECONDS_PER_HOUR,
  day: SECONDS_PER_DAY,
  week: 7 * SECONDS_PER_DAY,
  month: 30 * SECONDS_PER_DAY,
  quarter: 91 * SECONDS_PER_DAY,
  year: 365 * SECONDS_PER_DAY,
};
/** The TTL clause of an `engine_full` text, up to its SETTINGS. */
const TTL_CLAUSE = /\bTTL\b([\s\S]*?)(?:\bSETTINGS\b|$)/;
/** `toIntervalDay(3)` and `INTERVAL 3 DAY` (both spellings appear in `engine_full`). */
const TTL_FUNCTION = /toInterval(\w+?)\((\d+)\)/gi;
const TTL_KEYWORD = /\bINTERVAL\s+(\d+)\s+([a-z]+?)s?\b/gi;
/** The first and last days are partial: they are left out of the per-day estimate once there are this many days. */
const MIN_DAYS_TO_TRIM = 3;

export interface TableStats {
  table: string;
  rows: number;
  parts: number;
  bytesOnDisk: number;
  compressedBytes: number;
  uncompressedBytes: number;
  /** Unix seconds; null for a table whose partition key carries no time. */
  oldest: number | null;
  newest: number | null;
  /** Retention in seconds from the table's TTL; null when it has none. */
  ttlSeconds: number | null;
}

export interface DailyIngest {
  /** `YYYY-MM-DD` (UTC). */
  day: string;
  rows: number;
  bytes: number;
}

export interface ServiceStorage {
  service: string;
  rows: number;
  share: number;
  estimatedBytes: number;
}

export interface ServiceTrend {
  /** Unix ms of each day. */
  times: number[];
  byService: Map<string, Array<number | null>>;
}

export type ServiceSortKey = 'service' | 'rows' | 'share' | 'estimatedBytes';

export interface Totals {
  bytesOnDisk: number;
  compressedBytes: number;
  uncompressedBytes: number;
  rows: number;
  ratio: number | null;
}

/** Uncompressed over compressed; null when nothing is stored. */
export function compressionRatio(uncompressed: number, compressed: number): number | null {
  return compressed > 0 ? uncompressed / compressed : null;
}

export function formatRatio(ratio: number | null): string {
  return ratio === null ? NOT_AVAILABLE : `${ratio.toFixed(1)}:1`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return NOT_AVAILABLE;
  }
  let value = Math.abs(bytes);
  let unit = 0;
  while (value >= BYTES_PER_UNIT && unit < BYTE_UNITS.length - 1) {
    value /= BYTES_PER_UNIT;
    unit++;
  }
  const text = unit === 0 || value >= WHOLE_NUMBER_FROM ? Math.round(value).toString() : value.toFixed(1);
  return `${bytes < 0 ? '-' : ''}${text} ${BYTE_UNITS[unit]}`;
}

export function formatRetention(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) {
    return 'No TTL';
  }
  const days = seconds / SECONDS_PER_DAY;
  if (days >= 1) {
    return `${Number.isInteger(days) ? days : days.toFixed(1)} d`;
  }
  return `${Math.round(seconds / SECONDS_PER_HOUR)} h`;
}

/** Retention of a table from its `engine_full` text (the TTL's intervals added up); null without a TTL. */
export function parseTtlSeconds(engineFull: string): number | null {
  const clause = TTL_CLAUSE.exec(engineFull)?.[1];
  if (!clause) {
    return null;
  }
  let total = 0;
  for (const m of clause.matchAll(TTL_FUNCTION)) {
    total += Number(m[2]) * (TTL_UNIT_SECONDS[m[1].toLowerCase()] ?? 0);
  }
  for (const m of clause.matchAll(TTL_KEYWORD)) {
    total += Number(m[1]) * (TTL_UNIT_SECONDS[m[2].toLowerCase()] ?? 0);
  }
  return total > 0 ? total : null;
}

/** `20261217` (a `_partition_id`) or `2026-12-17` (a `system.parts` partition) to `2026-12-17`; null for any other key. */
export function partitionDay(partition: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(partition.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function dayToMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** Adds the per-table partitions into one row per day, oldest first. */
export function mergeDaily(rows: DailyIngest[]): DailyIngest[] {
  const byDay = new Map<string, DailyIngest>();
  for (const r of rows) {
    const day = byDay.get(r.day) ?? { day: r.day, rows: 0, bytes: 0 };
    day.rows += r.rows;
    day.bytes += r.bytes;
    byDay.set(r.day, day);
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Average bytes ingested per day; the first and last days are partial and skipped once there are enough days. */
export function estimatedBytesPerDay(daily: DailyIngest[]): number | null {
  if (daily.length === 0) {
    return null;
  }
  const full = daily.length >= MIN_DAYS_TO_TRIM ? daily.slice(1, -1) : daily;
  return full.reduce((sum, d) => sum + d.bytes, 0) / full.length;
}

export function totalsOf(tables: TableStats[]): Totals {
  const sum = (pick: (t: TableStats) => number) => tables.reduce((s, t) => s + pick(t), 0);
  const compressedBytes = sum((t) => t.compressedBytes);
  const uncompressedBytes = sum((t) => t.uncompressedBytes);
  return {
    bytesOnDisk: sum((t) => t.bytesOnDisk),
    compressedBytes,
    uncompressedBytes,
    rows: sum((t) => t.rows),
    ratio: compressionRatio(uncompressedBytes, compressedBytes),
  };
}

/** Average stored bytes per row of a table; 0 for an empty or missing one. */
export function averageRowBytes(table: Pick<TableStats, 'rows' | 'bytesOnDisk'> | undefined): number {
  return table && table.rows > 0 ? table.bytesOnDisk / table.rows : 0;
}

/**
 * Per-service rows, share of the table and estimated size. The size is rows x the table's average row
 * size (ClickHouse keeps no size per service), so it is approximate: services with wider spans are
 * under-estimated.
 */
export function serviceStorage(
  counts: Array<{ service: string; rows: number }>,
  avgRowBytes: number
): ServiceStorage[] {
  const total = counts.reduce((s, c) => s + c.rows, 0);
  return counts.map((c) => ({
    service: c.service,
    rows: c.rows,
    share: total > 0 ? c.rows / total : 0,
    estimatedBytes: c.rows * avgRowBytes,
  }));
}

/** Rows per service and day, laid on the sorted union of days; a day without spans is null (a gap). */
export function buildTrend(rows: Array<{ service: string; day: string; rows: number }>): ServiceTrend {
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const index = new Map(days.map((d, i) => [d, i]));
  const byService = new Map<string, Array<number | null>>();
  for (const r of rows) {
    const series = byService.get(r.service) ?? days.map(() => null);
    series[index.get(r.day)!] = r.rows;
    byService.set(r.service, series);
  }
  return { times: days.map(dayToMs), byService };
}

export function sortServices(rows: ServiceStorage[], key: ServiceSortKey, desc: boolean): ServiceStorage[] {
  const dir = desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const cmp = key === 'service' ? a.service.localeCompare(b.service) : a[key] - b[key];
    return cmp * dir || a.service.localeCompare(b.service);
  });
}

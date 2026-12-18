import {
  columnsQuery,
  dailyQuery,
  serviceCountsQuery,
  serviceTrendQuery,
  tablesQuery,
  ttlQuery,
} from '../contracts/storage';
import {
  averageRowBytes,
  buildTrend,
  compressionRatio,
  estimatedBytesPerDay,
  formatBytes,
  formatRatio,
  formatRetention,
  mergeDaily,
  parseTtlSeconds,
  partitionDay,
  serviceStorage,
  sortServices,
  totalsOf,
} from '../storage';

const TABLE = {
  rows: 100,
  parts: 1,
  bytesOnDisk: 1000,
  compressedBytes: 900,
  uncompressedBytes: 9000,
  oldest: null,
  newest: null,
  ttlSeconds: null,
};

describe('storage maths', () => {
  it('computes the compression ratio', () => {
    expect(compressionRatio(2000, 100)).toBe(20);
    expect(compressionRatio(10, 0)).toBeNull();
    expect(formatRatio(21.37)).toBe('21.4:1');
    expect(formatRatio(null)).toBe('–');
  });

  it('formats bytes and retention', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(1330143097)).toBe('1.2 GiB');
    expect(formatBytes(null)).toBe('–');
    expect(formatRetention(3 * 86400)).toBe('3 d');
    expect(formatRetention(43200)).toBe('12 h');
    expect(formatRetention(null)).toBe('No TTL');
  });

  it('parses the TTL of an engine definition', () => {
    const engine =
      'MergeTree PARTITION BY toDate(Timestamp) TTL toDateTime(Timestamp) + toIntervalDay(3) SETTINGS ttl_only_drop_parts = 1';
    expect(parseTtlSeconds(engine)).toBe(3 * 86400);
    expect(parseTtlSeconds('MergeTree ORDER BY x TTL ts + INTERVAL 2 WEEK')).toBe(14 * 86400);
    expect(parseTtlSeconds('MergeTree ORDER BY x TTL ts + INTERVAL 12 HOUR')).toBe(12 * 3600);
    expect(parseTtlSeconds('MergeTree ORDER BY x SETTINGS a = 1')).toBeNull();
  });

  it('normalises partitions to days', () => {
    expect(partitionDay('2026-12-17')).toBe('2026-12-17');
    expect(partitionDay('20261217')).toBe('2026-12-17');
    expect(partitionDay('tuple()')).toBeNull();
  });

  it('merges tables per day and estimates the size per day from full days', () => {
    const daily = mergeDaily([
      { day: '2026-12-16', rows: 5, bytes: 100 },
      { day: '2026-12-15', rows: 1, bytes: 10 },
      { day: '2026-12-16', rows: 5, bytes: 100 },
      { day: '2026-12-17', rows: 2, bytes: 20 },
    ]);
    expect(daily.map((d) => d.day)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17']);
    expect(daily[1]).toEqual({ day: '2026-12-16', rows: 10, bytes: 200 });
    expect(estimatedBytesPerDay(daily)).toBe(200);
    expect(estimatedBytesPerDay(daily.slice(0, 2))).toBe(105);
    expect(estimatedBytesPerDay([])).toBeNull();
  });

  it('totals tables and estimates service sizes from the average row size', () => {
    const totals = totalsOf([
      { table: 'a', ...TABLE },
      { table: 'b', ...TABLE },
    ]);
    expect(totals).toMatchObject({ bytesOnDisk: 2000, rows: 200, ratio: 10 });
    expect(averageRowBytes({ rows: 100, bytesOnDisk: 1000 })).toBe(10);
    expect(averageRowBytes(undefined)).toBe(0);
    const rows = serviceStorage(
      [
        { service: 'a', rows: 75 },
        { service: 'b', rows: 25 },
      ],
      10
    );
    expect(rows[0]).toEqual({ service: 'a', rows: 75, share: 0.75, estimatedBytes: 750 });
    expect(serviceStorage([], 10)).toEqual([]);
  });

  it('sorts services and builds the daily trend with gaps', () => {
    const rows = serviceStorage(
      [
        { service: 'b', rows: 1 },
        { service: 'a', rows: 3 },
        { service: 'c', rows: 3 },
      ],
      1
    );
    expect(sortServices(rows, 'rows', true).map((r) => r.service)).toEqual(['a', 'c', 'b']);
    expect(sortServices(rows, 'service', false).map((r) => r.service)).toEqual(['a', 'b', 'c']);
    const trend = buildTrend([
      { service: 'a', day: '2026-12-15', rows: 4 },
      { service: 'a', day: '2026-12-17', rows: 6 },
      { service: 'b', day: '2026-12-16', rows: 1 },
    ]);
    expect(trend.times).toHaveLength(3);
    expect(trend.byService.get('a')).toEqual([4, null, 6]);
    expect(trend.byService.get('b')).toEqual([null, 1, null]);
  });
});

describe('storage queries', () => {
  it('reads system tables for the database and the APM tables only', () => {
    for (const q of [tablesQuery('otel', 'otel_traces'), dailyQuery('otel', 'otel_traces')]) {
      expect(q.sql).toContain('FROM system.parts');
      expect(q.sql).toContain('WHERE active');
      expect(q.sql).toContain("database = 'otel'");
      expect(q.sql).toContain("startsWith(table, 'otel_metrics_')");
    }
    expect(ttlQuery('otel', 'otel_traces').sql).toContain('FROM system.tables');
    expect(columnsQuery('otel', 'otel_traces').sql).toContain("table = 'otel_traces'");
  });

  it('counts services from the traces table', () => {
    expect(serviceCountsQuery('otel', 'otel_traces').sql).toContain('FROM "otel"."otel_traces"');
    expect(serviceTrendQuery('otel', 'otel_traces').sql).toContain('_partition_id');
  });

  it('maps rows', () => {
    const parts = tablesQuery('otel', 'otel_traces').map([
      {
        table: 'otel_traces',
        rows: '10',
        parts: 2,
        bytes_on_disk: '100',
        compressed: 90,
        uncompressed: 900,
        oldest: 0,
        newest: 1700000000,
      },
    ]);
    expect(parts[0]).toMatchObject({ rows: 10, bytesOnDisk: 100, oldest: null, newest: 1700000000 });
    const ttl = ttlQuery('otel', 'otel_traces').map([
      { name: 'otel_traces', engine_full: 'MergeTree TTL t + toIntervalDay(3)' },
    ]);
    expect(ttl.get('otel_traces')).toBe(3 * 86400);
  });
});

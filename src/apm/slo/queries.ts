/** Contracts of the SLO page: the summary and the sparkline, each from spanmetrics or raw spans (sql.ts). */
import { ContractQuery, Row } from '../contracts/useContract';
import { toMillis } from '../contracts/rows';
import { Counts, Slo, SloCounts } from './model';
import { sloSparkSql, sloSummarySql, SloSource } from './sql';

export interface SloSparkPoint {
  time: number;
  /** SLI percent of the bucket, null without transactions. */
  sli: number | null;
}

export function sloSummaryQuery(
  source: SloSource,
  database: string,
  tracesTable: string,
  slo: Slo
): ContractQuery<SloCounts> {
  return {
    id: 'DC-SLO-01',
    source,
    sql: sloSummarySql(source, database, tracesTable, slo),
    map: (rows) => toSloCounts(rows[0]),
  };
}

export function sloSparkQuery(
  source: SloSource,
  database: string,
  tracesTable: string,
  slo: Slo
): ContractQuery<SloSparkPoint[]> {
  return {
    id: 'DC-SLO-02',
    source,
    sql: sloSparkSql(source, database, tracesTable, slo),
    map: (rows) =>
      rows.map((r) => {
        const total = Number(r.total);
        return { time: toMillis(r.bucket), sli: total > 0 ? (100 * Number(r.good)) / total : null };
      }),
  };
}

export function toSloCounts(row: Row | undefined): SloCounts {
  const counts = (suffix: string): Counts => ({
    good: Number(row?.[`good_${suffix}`] ?? 0),
    total: Number(row?.[`total_${suffix}`] ?? 0),
  });
  const first = Number(row?.first_ms ?? 0);
  return {
    window: counts('w'),
    last1h: counts('1h'),
    last6h: counts('6h'),
    last5m: counts('5m'),
    firstSeen: counts('w').total > 0 && first > 0 ? first : null,
  };
}

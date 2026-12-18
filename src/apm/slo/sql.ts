/**
 * SQL of the SLO page: one summary row per SLO (good / total transactions of the window and of the
 * burn periods) and a bucketed series for the sparkline. Spanmetrics (the duration histogram, per-flush
 * deltas) answer both; raw spans are the fallback when the metrics tables hold nothing for the SLO.
 * Every query is scoped by ServiceName (the sort key of both tables). Periods are relative to the
 * range end ($__toTime), the range being the SLO window.
 *
 * Latency "good" from spanmetrics is the sum of the buckets whose upper bound is at most the threshold,
 * so a threshold between two bucket bounds is read at the bound below it; raw spans are exact.
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { SM_ATTR, SM_FLUSH_SECONDS, SM_STATUS_ERROR } from '../constants';
import { RAW_FAILED } from '../sql/raw';
import { rawKinds, smKinds } from '../alerts/executors';
import { smBucket, smDeltaSql, smInRange } from '../sql/spanmetrics';
import { Slo } from './model';

export type SloSource = 'sm' | 'raw';

/** Bucket of the sparkline: 5 minutes up to a day, an hour beyond (at most 720 points). */
const SPARK_FINE_BUCKET_SECONDS = 300;
const SPARK_COARSE_BUCKET_SECONDS = 3600;
const SPARK_FINE_MAX_HOURS = 24;
const NS_PER_MS = 1e6;
/** A flush point at T covers (T - 60 s, T] and belongs to the bucket of T - 30 s. */
const SM_SHIFT = `INTERVAL ${SM_FLUSH_SECONDS / 2} SECOND`;

export function sparkBucketSeconds(windowHours: number): number {
  return windowHours <= SPARK_FINE_MAX_HOURS ? SPARK_FINE_BUCKET_SECONDS : SPARK_COARSE_BUCKET_SECONDS;
}

/** One row: window / 1 h / 6 h / 5 m counts and the first point's time. */
export function sloSummarySql(source: SloSource, database: string, tracesTable: string, slo: Slo): string {
  const time = source === 'sm' ? `TimeUnix - ${SM_SHIFT}` : 'Timestamp';
  const from = source === 'sm' ? smSeries(database, slo) : rawSeries(database, tracesTable, slo);
  const period = (name: string, interval: string) =>
    `sumIf(good, ${time} > $__toTime - INTERVAL ${interval}) AS good_${name}, sumIf(total, ${time} > $__toTime - INTERVAL ${interval}) AS total_${name}`;
  return `SELECT sum(good) AS good_w, sum(total) AS total_w,
  ${period('1h', '1 HOUR')},
  ${period('6h', '6 HOUR')},
  ${period('5m', '5 MINUTE')},
  toUnixTimestamp64Milli(toDateTime64(minIf(${time}, total > 0), 3)) AS first_ms
FROM (${from})`;
}

/** Rows (bucket, good, total) over the range, for the SLI sparkline. */
export function sloSparkSql(source: SloSource, database: string, tracesTable: string, slo: Slo): string {
  const seconds = sparkBucketSeconds(slo.windowHours);
  if (source === 'sm') {
    return `SELECT ${smBucket(seconds)} AS bucket, sum(good) AS good, sum(total) AS total
FROM (${smSeries(database, slo)})
GROUP BY bucket
ORDER BY bucket`;
  }
  return `SELECT toStartOfInterval(Timestamp, INTERVAL ${seconds} SECOND) AS bucket, sum(good) AS good, sum(total) AS total
FROM (${rawSeries(database, tracesTable, slo)})
GROUP BY bucket
ORDER BY bucket`;
}

/** Rows of (TimeUnix, good, total) per flush delta, in range. */
function smSeries(database: string, slo: Slo): string {
  const conditions = [
    `ServiceName = ${quoteString(slo.service)}`,
    `Attributes[${quoteString(SM_ATTR.spanKind)}] IN (${smKinds(slo.transactionType).map(quoteString).join(', ')})`,
    ...(slo.transactionName
      ? [`Attributes[${quoteString(SM_ATTR.spanName)}] = ${quoteString(slo.transactionName)}`]
      : []),
  ];
  const delta = smDeltaSql({ database, conditions, transactionsOnly: false });
  return `SELECT TimeUnix, toFloat64(dCount) AS total, toFloat64(${smGood(slo)}) AS good
  FROM (${delta})
  WHERE ${smInRange()}`;
}

function smGood(slo: Slo): string {
  if (slo.sli === 'availability') {
    return `if(Attributes[${quoteString(SM_ATTR.statusCode)}] = ${quoteString(SM_STATUS_ERROR)}, 0, dCount)`;
  }
  const threshold = Number(slo.thresholdMs);
  return `arraySum(arrayMap((c, i) -> if(i <= length(ExplicitBounds) AND ExplicitBounds[i] <= ${threshold}, c, 0), dBuckets, arrayEnumerate(dBuckets)))`;
}

/** Rows of (Timestamp, good, total) per transaction span, in range. */
function rawSeries(database: string, tracesTable: string, slo: Slo): string {
  const where = [
    'Timestamp >= $__fromTime AND Timestamp <= $__toTime',
    `ServiceName = ${quoteString(slo.service)}`,
    `SpanKind IN (${rawKinds(slo.transactionType).map(quoteString).join(', ')})`,
    ...(slo.transactionName ? [`SpanName = ${quoteString(slo.transactionName)}`] : []),
  ];
  const good =
    slo.sli === 'availability' ? `NOT (${RAW_FAILED})` : `Duration <= ${Number(slo.thresholdMs) * NS_PER_MS}`;
  return `SELECT Timestamp, toFloat64(1) AS total, toFloat64(${good}) AS good
  FROM ${quoteIdentifier(database)}.${quoteIdentifier(tracesTable)}
  WHERE ${where.join('\n    AND ')}`;
}

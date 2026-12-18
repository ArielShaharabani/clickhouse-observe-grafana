/**
 * SQL of the burn-rate alert: the burn rate of the SLO over a long and a short window, the smaller
 * of the two as `value` (both windows must burn above the threshold: multi-window, multi-burn-rate).
 * Raw spans, relative to now(), one row for the SLO's service in the alert label columns, scoped by ServiceName.
 */
import { quoteIdentifier, quoteString } from '../../sql/queryBuilder';
import { rawKinds } from '../alerts/executors';
import { RAW_FAILED } from '../sql/raw';
import { TRACES_TABLE } from '../constants';
import { budgetFraction, Slo } from './model';

const NS_PER_MS = 1e6;
const SECONDS_PER_MINUTE = 60;
/** Alert label columns (alerts/executors.ts ALERT_LABEL_COLUMNS). */
const LABELS = `ServiceName AS service, '' AS environment, '' AS type, '' AS transaction`;

export interface BurnWindows {
  longMinutes: number;
  shortMinutes: number;
}

export function sloBurnRateSql(database: string, slo: Slo, windows: BurnWindows): string {
  const long = windows.longMinutes * SECONDS_PER_MINUTE;
  const short = windows.shortMinutes * SECONDS_PER_MINUTE;
  const bad = slo.sli === 'availability' ? RAW_FAILED : `Duration > ${Number(slo.thresholdMs) * NS_PER_MS}`;
  const where = [
    `Timestamp >= now64(9) - toIntervalSecond(${long})`,
    `ServiceName = ${quoteString(slo.service)}`,
    `SpanKind IN (${rawKinds(slo.transactionType).map(quoteString).join(', ')})`,
    ...(slo.transactionName ? [`SpanName = ${quoteString(slo.transactionName)}`] : []),
  ];
  const budget = budgetFraction(slo.target);
  return `SELECT now() AS time, ${LABELS},
  round(least(badLong / totalLong, badShort / totalShort) / ${budget}, 2) AS value
FROM (
  SELECT ServiceName,
    count() AS totalLong, countIf(${bad}) AS badLong,
    countIf(Timestamp >= now64(9) - toIntervalSecond(${short})) AS totalShort,
    countIf(${bad} AND Timestamp >= now64(9) - toIntervalSecond(${short})) AS badShort
  FROM ${quoteIdentifier(database)}.${quoteIdentifier(TRACES_TABLE)}
  WHERE ${where.join('\n    AND ')}
  GROUP BY ServiceName
  HAVING totalLong > 0 AND totalShort > 0)`;
}

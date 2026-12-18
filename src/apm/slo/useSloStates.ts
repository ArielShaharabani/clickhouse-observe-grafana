/**
 * The state of one SLO (SLI now, budget, burn rates) and its sparkline. Spanmetrics answer first;
 * when they hold nothing for the SLO the same question runs on raw spans.
 */
import { useMemo } from 'react';
import { rangeUtil, TimeRange } from '@grafana/data';
import { useApm } from '../ApmContext';
import { ContractState, pending, useContract } from '../contracts/useContract';
import { Slo, SloCounts, SloState, sloState } from './model';
import { SloSparkPoint, sloSparkQuery, sloSummaryQuery } from './queries';
import { SloSource } from './sql';

export interface SloView {
  state: SloState | undefined;
  loading: boolean;
  error: string | undefined;
  source: SloSource | undefined;
  spark: SloSparkPoint[] | undefined;
}

/** Summary only (badges), or with the sparkline (the list). */
export function useSloView(slo: Slo, withSpark: boolean): SloView {
  const { config, database, refreshNonce } = useApm();
  const range = useMemo<TimeRange>(
    () => rangeUtil.convertRawToRange({ from: `now-${slo.windowHours}h`, to: 'now' }),
    [slo.windowHours]
  );
  const table = config.logsTable;
  const sm = useContract(sloSummaryQuery('sm', database, table, slo), config.datasourceUid, range, refreshNonce);
  const useRaw = isEmpty(sm);
  const raw = useContract(
    useRaw ? sloSummaryQuery('raw', database, table, slo) : null,
    config.datasourceUid,
    range,
    refreshNonce
  );
  const source: SloSource | undefined = useRaw ? 'raw' : sm.data ? 'sm' : undefined;
  const summary = useRaw ? raw : sm;
  const spark = useContract(
    withSpark && source ? sloSparkQuery(source, database, table, slo) : null,
    config.datasourceUid,
    range,
    refreshNonce
  );
  const state = useMemo(() => (summary.data ? sloState(slo, summary.data) : undefined), [summary.data, slo]);
  return { state, loading: pending(summary), error: summary.error, source, spark: spark.data };
}

function isEmpty(s: ContractState<SloCounts>): boolean {
  return s.data !== undefined && s.data.window.total === 0;
}

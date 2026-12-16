/**
 * The two correlation tabs of the transaction detail page (APM-CORR-01): latency correlations and
 * failed transaction correlations. Each runs its analysis (correlations/useCorrelations.ts), maps
 * the results to table rows and, on Filter / Exclude, adds a pill to the shared search and goes
 * back to the trace samples like Kibana.
 */
import React, { useMemo, useState } from 'react';
import { useApm } from '../../ApmContext';
import { APM_URL } from '../../constants';
import { pairKey } from '../../contracts/correlations';
import { GroupInput, LatencyDistribution } from '../../contracts/transaction';
import { FailedCorrelation, LatencyCorrelation } from '../../correlations/analysis';
import { failureImpact, latencyImpact } from '../../correlations/stats';
import { useFailedCorrelations, useLatencyCorrelations } from '../../correlations/useCorrelations';
import { ApmScope } from '../../handoff';
import { makeFilter } from '../../../sql/filters';
import { CorrelationRow, CorrelationsView } from './CorrelationsView';

interface Props {
  group: GroupInput;
  scope: ApmScope;
  distribution: LatencyDistribution | undefined;
  distributionLoading: boolean;
}

export function LatencyCorrelationsTab(p: Props) {
  const [nonce, setNonce] = useState(0);
  const run = useLatencyCorrelations(p.group, p.distribution, nonce);
  const rows = useMemo(() => run.results.map(latencyRow), [run.results]);
  return <CorrelationsView {...p} kind="latency" run={run} rows={rows} onRefresh={() => setNonce((n) => n + 1)} onFilter={useFilter()} />;
}

export function FailedCorrelationsTab(p: Props) {
  const [nonce, setNonce] = useState(0);
  const run = useFailedCorrelations(p.group, p.distribution, nonce);
  const rows = useMemo(() => run.results.map(failedRow), [run.results]);
  return <CorrelationsView {...p} kind="failed" run={run} rows={rows} onRefresh={() => setNonce((n) => n + 1)} onFilter={useFilter()} />;
}

function useFilter() {
  const { search } = useApm();
  return (expression: string, value: string, exclude: boolean) => {
    search.addFilters([makeFilter(expression, value, exclude ? '!=' : '=')]);
    search.setApm({ [APM_URL.detailTab]: undefined, [APM_URL.sampleIndex]: undefined });
  };
}

function latencyRow(r: LatencyCorrelation): CorrelationRow {
  return { ...r, id: pairKey(r), metric: r.correlation, impact: latencyImpact(r.correlation, r.fallback) };
}

function failedRow(r: FailedCorrelation): CorrelationRow {
  return {
    ...r,
    id: pairKey(r),
    metric: r.normalizedScore,
    impact: failureImpact(r.pValue, r.fallback),
    pValue: r.pValue,
    failurePercentage: r.failurePercentage,
    successPercentage: r.successPercentage,
  };
}

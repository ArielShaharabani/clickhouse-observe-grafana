/**
 * Metrics tab "Requests" section (APM-MET-13): the SDK's semantic-convention duration histograms
 * (HTTP / RPC, server / client) by operation and status class, latency, and an operations table.
 */
import React, { useMemo } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { InteractiveTable, RadioButtonGroup, useStyles2 } from '@grafana/ui';
import { useApm } from '../ApmContext';
import { APM_URL } from '../constants';
import { operationsQuery, OperationRow } from '../contracts/metrics';
import { useContract } from '../contracts/useContract';
import { Protocol } from '../metrics/dispatch';
import { formatCell } from '../metrics/format';
import { MetricsHandoffScope } from '../metrics/handoff';
import { PanelDef } from '../metrics/panels';
import { rangeSecondsOf } from '../sql/buckets';
import { MetricsScope, SeriesSpec } from '../sql/metrics';
import { MetricPanel } from './MetricPanel';

interface Props {
  protocols: Protocol[];
  scope: MetricsScope;
  handoff: MetricsHandoffScope;
}

const LATENCY_STATS: Array<{ stat: NonNullable<SeriesSpec['stat']>; label: string }> = [
  { stat: 'avg_v', label: 'avg' },
  { stat: 'p50', label: 'p50' },
  { stat: 'p95', label: 'p95' },
  { stat: 'p99', label: 'p99' },
];

export function RequestsSection({ protocols, scope, handoff }: Props) {
  const styles = useStyles2(getStyles);
  const { config, search, refreshNonce } = useApm();
  const wanted = search.get(APM_URL.protocol);
  const protocol = protocols.find((p) => p.id === wanted) ?? protocols[0];
  const panels = useMemo(() => requestPanels(protocol), [protocol]);
  const table = useContract(
    operationsQuery(scope, panels.base, protocol.operation, protocol.error, rangeSecondsOf(search.timeRange)),
    config.datasourceUid,
    search.timeRange,
    refreshNonce
  );
  return (
    <div data-testid="apm-metrics-requests" className={styles.section}>
      {protocols.length > 1 && (
        <RadioButtonGroup
          size="sm"
          value={protocol.id}
          options={protocols.map((p) => ({ value: p.id, label: p.label }))}
          onChange={(v) => search.setApm({ [APM_URL.protocol]: v })}
        />
      )}
      <div className={styles.grid}>
        {panels.charts.map((def) => (
          <MetricPanel key={`${protocol.id}-${def.id}`} def={def} scope={scope} handoff={handoff} />
        ))}
      </div>
      <OperationsTable toSeconds={protocol.toSeconds} rows={table.data ?? []} loading={table.loading} error={table.error} />
    </div>
  );
}

/** R01 throughput by operation, R02 by status class, R03 latency, from one request metric. */
export function requestPanels(p: Protocol): { charts: PanelDef[]; base: SeriesSpec } {
  const base: SeriesSpec = { kind: 'hist', table: 'histogram', metrics: [p.metric], label: 'requests', stat: 'per_s' };
  const statusClass = p.id.startsWith('http')
    ? `if(${p.status} = 0, 'none', concat(toString(intDiv(${p.status}, 100)), 'xx'))`
    : `if(${p.status} = '', 'OK', ${p.status})`;
  const note = `${p.metric} histogram (${p.label}), cumulative deltas per bucket.`;
  return {
    base,
    charts: [
      { id: 'R01', title: 'Throughput by operation (req / s)', note, format: 'number', series: [{ ...base, keyExpr: p.operation }] },
      { id: 'R02', title: 'Throughput by status (req / s)', note, format: 'number', chartType: 'bar', series: [{ ...base, keyExpr: statusClass }] },
      {
        id: 'R03',
        title: 'Latency',
        note: `${note} Percentiles are interpolated inside the histogram buckets.`,
        format: 'seconds',
        series: LATENCY_STATS.map((l) => ({ ...base, label: l.label, stat: l.stat, scale: p.toSeconds })),
      },
    ],
  };
}

function OperationsTable({ rows, loading, error, toSeconds }: { rows: OperationRow[]; loading: boolean; error: string | undefined; toSeconds: number }) {
  const styles = useStyles2(getStyles);
  type Cell = { row: { original: OperationRow } };
  const sec = (v: number | null) => (v === null ? '–' : `${formatCell(v * toSeconds * 1000, 'number')} ms`);
  const columns = [
    { id: 'operation', header: 'Operation', sortType: 'string' as const, cell: ({ row }: Cell) => row.original.operation || '(none)' },
    { id: 'requests', header: 'Requests', cell: ({ row }: Cell) => formatCell(row.original.requests, 'number') },
    { id: 'perSecond', header: 'Req / s', cell: ({ row }: Cell) => formatCell(row.original.perSecond, 'number') },
    { id: 'errorRatio', header: 'Error %', cell: ({ row }: Cell) => formatCell(row.original.errorRatio ?? 0, 'percent') },
    { id: 'avg', header: 'Avg', cell: ({ row }: Cell) => sec(row.original.avg) },
    { id: 'p50', header: 'p50', cell: ({ row }: Cell) => sec(row.original.p50) },
    { id: 'p95', header: 'p95', cell: ({ row }: Cell) => sec(row.original.p95) },
    { id: 'p99', header: 'p99', cell: ({ row }: Cell) => sec(row.original.p99) },
  ];
  return (
    <div className={loading ? styles.stale : undefined} data-testid="apm-metrics-operations">
      {error && <div className={styles.error}>{error}</div>}
      <InteractiveTable columns={columns} data={rows.map((r) => ({ ...r, id: r.operation }))} getRowId={(r) => r.operation} pageSize={10} />
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  section: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  grid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
    gap: ${theme.spacing(1)};
  `,
  stale: css`
    opacity: 0.6;
  `,
  error: css`
    color: ${theme.colors.error.text};
  `,
});

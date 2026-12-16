/**
 * The Transactions table (APM-TXN-05): one row per transaction group with latency, throughput and
 * failed-rate sparklines and the impact bar. Names link to the transaction detail page; the name
 * search filters the fetched groups on the client.
 */
import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Input, InteractiveTable, Tooltip, useStyles2, useTheme2 } from '@grafana/ui';
import { Link, useLocation } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { APM_ROUTE, APM_URL } from '../constants';
import { TimePoint, TransactionGroup } from '../contracts/serviceOverview';
import { formatDuration, formatRate, formatThroughput } from '../format';
import { ApmScope } from '../handoff';
import { SpanSource } from '../sql/source';
import { HandoffButtons } from './HandoffButtons';
import { Spark } from './Spark';
import { LATENCY_AGGS, LatencyAgg, sourceNote } from './TransactionCharts';

const IMPACT_HELP = 'The most used and slowest endpoints in your service. Calculated by multiplying latency by throughput.';
export const TXN_PAGE_SIZE = 10;

interface Props {
  groups: TransactionGroup[] | undefined;
  loading: boolean;
  source: SpanSource | undefined;
  spark: Map<string, TimePoint[]> | undefined;
  latencyAgg: LatencyAgg;
  transactionType: string;
  service: string;
  scope: ApmScope;
}

type Cell = { row: { original: TransactionGroup } };

export function TransactionsTable(p: Props) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const location = useLocation();
  const [query, setQuery] = useState('');
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (p.groups ?? []).filter((g) => !q || g.name.toLowerCase().includes(q));
  }, [p.groups, query]);
  const latencyColumn = LATENCY_AGGS.find((a) => a.value === p.latencyAgg)!.column;
  const detailPath = `${APM_ROUTE}/services/${encodeURIComponent(p.service)}/transactions/view`;

  const columns = useMemo(() => {
    const series = (name: string, pick: (t: TimePoint) => number | null) => {
      const pts = p.spark?.get(name) ?? [];
      return { times: pts.map((t) => t.time), values: pts.map(pick) };
    };
    const metric = (text: string, s: { times: number[]; values: Array<number | null> }, color: string) => (
      <div className={styles.metric}>
        <Spark times={s.times} values={s.values} color={color} />
        <span className={styles.metricText}>{text}</span>
      </div>
    );
    const latencyOf = (g: TransactionGroup) => (p.latencyAgg === 'p95' ? g.p95Ms : p.latencyAgg === 'p99' ? g.p99Ms : g.avgMs);
    return [
      {
        id: 'name',
        header: 'Name',
        sortType: 'string' as const,
        cell: ({ row }: Cell) => {
          const params = new URLSearchParams(location.search);
          params.set(APM_URL.transactionName, row.original.name);
          params.set(APM_URL.transactionType, p.transactionType);
          // A new group starts at its first sample, with no selection from the previous one.
          [APM_URL.sampleIndex, APM_URL.sampleRangeFrom, APM_URL.sampleRangeTo, APM_URL.traceId, APM_URL.spanId].forEach((k) => params.delete(k));
          return (
            <Link className={styles.name} to={{ pathname: prefixRoute(detailPath), search: params.toString() }}>
              {row.original.name}
            </Link>
          );
        },
      },
      {
        id: 'avgMs',
        header: latencyColumn,
        sortType: numberSort((g) => latencyOf(g)),
        sortDescFirst: true,
        cell: ({ row }: Cell) =>
          metric(formatDuration(latencyOf(row.original)), series(row.original.name, (t) => t.avgMs), theme.visualization.getColorByName('blue')),
      },
      {
        id: 'tpm',
        header: 'Throughput',
        sortType: numberSort((g) => g.tpm),
        sortDescFirst: true,
        cell: ({ row }: Cell) =>
          metric(formatThroughput(row.original.tpm), series(row.original.name, (t) => t.tpm), theme.visualization.getColorByName('green')),
      },
      {
        id: 'failureRate',
        header: 'Failed transaction rate',
        sortType: numberSort((g) => g.failureRate),
        sortDescFirst: true,
        cell: ({ row }: Cell) =>
          metric(formatRate(row.original.failureRate), series(row.original.name, (t) => t.failureRate), theme.visualization.getColorByName('red')),
      },
      {
        id: 'impact',
        header: (
          <Tooltip content={IMPACT_HELP}>
            <span>Impact</span>
          </Tooltip>
        ),
        sortType: numberSort((g) => g.impact),
        sortDescFirst: true,
        cell: ({ row }: Cell) => (
          <div className={styles.impactTrack} aria-label={`Impact ${Math.round(row.original.impact)} of 100`}>
            <div className={styles.impactBar} style={{ width: `${Math.max(1, row.original.impact)}%` }} />
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }: Cell) => <HandoffButtons scope={{ ...p.scope, transactionName: row.original.name }} />,
      },
    ];
  }, [p.spark, p.latencyAgg, p.transactionType, p.scope, latencyColumn, detailPath, location.search, styles, theme]);

  return (
    <div className={styles.panel} data-testid="apm-transactions">
      <div className={styles.panelHeader}>
        <h3 className={styles.panelTitle}>Transactions</h3>
        {p.source && (
          <Tooltip content={sourceNote(p.source)}>
            <span className={styles.source}>{p.source === 'sm' ? 'spanmetrics' : 'raw spans'}</span>
          </Tooltip>
        )}
      </div>
      <Input
        className={styles.search}
        placeholder="Search transactions by name"
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        data-testid="apm-transactions-search"
      />
      <div className={p.loading ? styles.stale : undefined}>
        {p.groups && rows.length === 0 ? (
          <div className={styles.empty}>No transactions found</div>
        ) : (
          <InteractiveTable
            columns={columns}
            data={rows}
            getRowId={(g: TransactionGroup) => g.name}
            pageSize={TXN_PAGE_SIZE}
            initialSortBy={[{ id: 'impact', desc: true }]}
          />
        )}
      </div>
    </div>
  );
}

/** Sort nulls last whatever the direction (react-table flips the result for descending). */
function numberSort(pick: (g: TransactionGroup) => number | null) {
  return (a: { original: TransactionGroup }, b: { original: TransactionGroup }) => {
    const x = pick(a.original) ?? -Infinity;
    const y = pick(b.original) ?? -Infinity;
    return x === y ? 0 : x > y ? 1 : -1;
  };
}

const getStyles = (theme: GrafanaTheme2) => ({
  panel: css`
    padding: ${theme.spacing(1, 1.5)};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.primary};
    overflow-x: auto;
  `,
  panelHeader: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    margin-bottom: ${theme.spacing(1)};
  `,
  panelTitle: css`
    margin: 0;
    font-size: ${theme.typography.h6.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  source: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  search: css`
    margin-bottom: ${theme.spacing(1)};
  `,
  name: css`
    color: ${theme.colors.text.link};
    font-weight: ${theme.typography.fontWeightMedium};
    &:hover {
      text-decoration: underline;
    }
  `,
  metric: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
  metricText: css`
    min-width: 72px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  `,
  impactTrack: css`
    width: 96px;
    height: 8px;
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.secondary};
  `,
  impactBar: css`
    height: 100%;
    border-radius: ${theme.shape.radius.default};
    background: ${theme.visualization.getColorByName('blue')};
  `,
  stale: css`
    opacity: 0.6;
    transition: opacity 0.2s;
  `,
  empty: css`
    padding: ${theme.spacing(3)};
    text-align: center;
    color: ${theme.colors.text.secondary};
  `,
});

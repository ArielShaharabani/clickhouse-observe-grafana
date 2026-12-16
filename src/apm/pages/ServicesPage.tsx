/**
 * Service inventory (feature 1; behaviour-global-inventory.md GLOBAL-04/05, contracts DC-INV-01/02):
 * every service with traffic in the range, its main transaction type and latency, throughput and
 * failed-transaction rate, each with a sparkline. Name links to the service overview, keeping the
 * search context; hovering a name offers Observe's filter for / out / copy.
 */
import React, { useEffect, useMemo } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Icon, InteractiveTable, Tooltip, useStyles2, useTheme2 } from '@grafana/ui';
import { Link, useLocation } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { useApm } from '../ApmContext';
import { CellActions } from '../components/CellActions';
import { Spark } from '../components/Spark';
import { APM_ROUTE, APM_URL } from '../constants';
import { serviceInventoryQuery, serviceSparklinesQuery, ServiceRow, SparkPoint } from '../contracts/inventory';
import { useContract } from '../contracts/useContract';
import { formatDuration, formatRate, formatThroughput } from '../format';
import { bucketSeconds, rangeSecondsOf, SPARKLINE_BUCKETS } from '../sql/buckets';

/** Sparklines are fetched for at most this many services (the table's first pages). */
const SPARKLINE_SERVICES = 100;
const PAGE_SIZE = 25;

export function ServicesPage() {
  const styles = useStyles2(getStyles);
  const { config, database, conditions, search, refreshNonce, setLoading } = useApm();
  const { timeRange } = search;
  const rangeSeconds = rangeSecondsOf(timeRange);
  const input = { database, tracesTable: config.logsTable, conditions, rangeSeconds };

  const table = useContract(serviceInventoryQuery(input), config.datasourceUid, timeRange, refreshNonce);
  const rows = useMemo(() => [...(table.data ?? [])].sort((a, b) => b.throughput - a.throughput), [table.data]);
  const services = rows.slice(0, SPARKLINE_SERVICES).map((r) => r.service);
  const spark = useContract(
    services.length > 0
      ? serviceSparklinesQuery({ ...input, services, bucketSeconds: bucketSeconds(rangeSeconds, SPARKLINE_BUCKETS) })
      : null,
    config.datasourceUid,
    timeRange,
    refreshNonce
  );

  useEffect(() => setLoading('inventory', table.loading || spark.loading), [table.loading, spark.loading, setLoading]);
  useEffect(() => () => setLoading('inventory', false), [setLoading]);

  const columns = useServiceColumns(spark.data);

  if (table.error) {
    return (
      <Alert severity="error" title="Services could not be loaded">
        {table.error}
      </Alert>
    );
  }
  if (table.data && rows.length === 0) {
    return (
      <div className={styles.empty} data-testid="apm-services-empty">
        No services found in this time range. Try a longer range or remove filters.
      </div>
    );
  }
  return (
    <div className={table.loading ? styles.stale : undefined} data-testid="apm-services">
      <div className={styles.caption}>
        {rows.length} services
        {table.source && (
          <Tooltip content={sourceNote(table.source)}>
            <Icon name="info-circle" size="sm" className={styles.info} aria-label={sourceNote(table.source)} />
          </Tooltip>
        )}
      </div>
      <InteractiveTable
        columns={columns}
        data={rows}
        getRowId={(r: ServiceRow) => r.service}
        pageSize={PAGE_SIZE}
        initialSortBy={[{ id: 'throughput', desc: true }]}
      />
    </div>
  );
}

function useServiceColumns(spark: Map<string, SparkPoint[]> | undefined) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const { search } = useApm();
  const location = useLocation();
  return useMemo(() => {
    const series = (service: string, pick: (p: SparkPoint) => number | null) => {
      const pts = spark?.get(service) ?? [];
      return { times: pts.map((p) => p.time), values: pts.map(pick) };
    };
    const metricCell = (text: string, s: { times: number[]; values: Array<number | null> }, color: string) => (
      <div className={styles.metric}>
        <Spark times={s.times} values={s.values} color={color} />
        <span className={styles.metricText}>{text}</span>
      </div>
    );
    return [
      {
        id: 'service',
        header: 'Name',
        sortType: 'string' as const,
        cell: ({ row }: { row: { original: ServiceRow } }) => {
          const r = row.original;
          const params = new URLSearchParams(location.search);
          params.set(APM_URL.transactionType, r.transactionType);
          return (
            <CellActions field="ServiceName" fieldLabel="Service" value={r.service} addFilter={(p) => search.addFilters([p])}>
              <Link
                className={styles.name}
                to={{ pathname: prefixRoute(`${APM_ROUTE}/services/${encodeURIComponent(r.service)}/overview`), search: params.toString() }}
              >
                {r.service}
              </Link>
              {r.language && <span className={styles.lang}>{r.language}</span>}
            </CellActions>
          );
        },
      },
      {
        id: 'environments',
        header: 'Environment',
        cell: ({ row }: { row: { original: ServiceRow } }) =>
          row.original.environments.length > 0 ? row.original.environments.join(', ') : <span className={styles.muted}>Not defined</span>,
      },
      {
        id: 'transactionType',
        header: 'Transaction type',
        sortType: 'string' as const,
      },
      {
        id: 'latencyMs',
        header: 'Latency (avg.)',
        sortType: numberSort('latencyMs'),
        sortDescFirst: true,
        cell: ({ row }: { row: { original: ServiceRow } }) =>
          metricCell(formatDuration(row.original.latencyMs), series(row.original.service, (p) => p.latencyMs), theme.visualization.getColorByName('blue')),
      },
      {
        id: 'throughput',
        header: 'Throughput',
        sortType: numberSort('throughput'),
        sortDescFirst: true,
        cell: ({ row }: { row: { original: ServiceRow } }) =>
          metricCell(formatThroughput(row.original.throughput), series(row.original.service, (p) => p.throughput), theme.visualization.getColorByName('green')),
      },
      {
        id: 'failureRate',
        header: 'Failed transaction rate',
        sortType: numberSort('failureRate'),
        sortDescFirst: true,
        cell: ({ row }: { row: { original: ServiceRow } }) =>
          metricCell(formatRate(row.original.failureRate), series(row.original.service, (p) => p.failureRate), theme.visualization.getColorByName('red')),
      },
    ];
  }, [spark, styles, theme, search, location.search]);
}

/** Sort nulls last whatever the direction (react-table flips the result for descending). */
function numberSort(key: 'latencyMs' | 'throughput' | 'failureRate') {
  return (a: { original: ServiceRow }, b: { original: ServiceRow }) => {
    const x = a.original[key] ?? -Infinity;
    const y = b.original[key] ?? -Infinity;
    return x === y ? 0 : x > y ? 1 : -1;
  };
}

function sourceNote(source: string): string {
  return source === 'sm'
    ? 'From the collector’s spanmetrics (about a minute behind), plus raw spans for root spans spanmetrics cannot see.'
    : 'From raw spans: the search or filters use span fields the spanmetrics do not have.';
}

const getStyles = (theme: GrafanaTheme2) => ({
  caption: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    margin-bottom: ${theme.spacing(1)};
  `,
  info: css`
    color: ${theme.colors.text.secondary};
  `,
  stale: css`
    opacity: 0.6;
    transition: opacity 0.2s;
  `,
  empty: css`
    padding: ${theme.spacing(4)};
    text-align: center;
    color: ${theme.colors.text.secondary};
  `,
  name: css`
    color: ${theme.colors.text.link};
    font-weight: ${theme.typography.fontWeightMedium};
    &:hover {
      text-decoration: underline;
    }
  `,
  lang: css`
    margin-left: ${theme.spacing(1)};
    padding: 0 ${theme.spacing(0.5)};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.secondary};
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  muted: css`
    color: ${theme.colors.text.secondary};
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
});

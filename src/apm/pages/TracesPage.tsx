/**
 * Top-level Traces page (feature 16; behaviour-transactions-traces.md APM-TRACES-01, DC-INV-03):
 * root transactions of every service grouped by originating service + name, impact descending.
 * Name opens the transaction detail of that group, the service its overview; "Explore traces"
 * and the row action hand off to Discover with the same search context.
 */
import React, { useEffect, useMemo } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import { Alert, Button, Icon, IconButton, InteractiveTable, Tooltip, useStyles2, useTheme2 } from '@grafana/ui';
import { Link, useLocation } from 'react-router-dom';
import { makeFilter } from '../../sql/filters';
import { prefixRoute } from '../../utils/utils.routing';
import { useApm } from '../ApmContext';
import { CellActions } from '../components/CellActions';
import { APM_ROUTE, APM_URL } from '../constants';
import { TraceGroup, tracesListQuery } from '../contracts/traces';
import { useContract } from '../contracts/useContract';
import { formatDuration, formatThroughput } from '../format';
import { discoverSpansUrl } from '../handoff';
import { rangeSecondsOf } from '../sql/buckets';

const PAGE_SIZE = 25;
const IMPACT_HELP = 'The most used and slowest root transactions. Calculated from their total time, scaled 0-100 across the list.';
const SOURCE_NOTE = 'From raw spans: root spans (no parent) of every service. Spanmetrics have no parent, so this page always reads spans.';

export function TracesPage() {
  const styles = useStyles2(getStyles);
  const { config, view, database, conditions, search, refreshNonce, setLoading } = useApm();
  const { timeRange } = search;
  const rangeSeconds = rangeSecondsOf(timeRange);
  const list = useContract(
    tracesListQuery({ database, tracesTable: config.logsTable, conditions, rangeSeconds }),
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  useEffect(() => setLoading('traces', list.loading), [list.loading, setLoading]);
  useEffect(() => () => setLoading('traces', false), [setLoading]);
  const columns = useTraceColumns();

  const scope = { view, search: search.search, filters: search.filters, timeRange };
  if (list.error) {
    return (
      <Alert severity="error" title="Traces could not be loaded">
        {list.error}
      </Alert>
    );
  }
  return (
    <div className={list.loading ? styles.stale : undefined} data-testid="apm-traces">
      <div className={styles.caption}>
        <span>{list.data ? `${list.data.length} trace groups` : ''}</span>
        <Tooltip content={SOURCE_NOTE}>
          <Icon name="info-circle" size="sm" className={styles.info} aria-label={SOURCE_NOTE} />
        </Tooltip>
        <Button
          className={styles.explore}
          size="sm"
          variant="secondary"
          icon="compass"
          onClick={() => locationService.push(discoverSpansUrl(scope))}
        >
          Explore traces
        </Button>
      </div>
      {list.data && list.data.length === 0 ? (
        <div className={styles.empty} data-testid="apm-traces-empty">
          <p className={styles.emptyTitle}>No traces found for this query</p>
          <p>Try another time range or reset the search filter.</p>
        </div>
      ) : (
        <InteractiveTable
          columns={columns}
          data={list.data ?? []}
          getRowId={(g: TraceGroup) => `${g.service}\u0000${g.name}`}
          pageSize={PAGE_SIZE}
          initialSortBy={[{ id: 'impact', desc: true }]}
        />
      )}
    </div>
  );
}

function useTraceColumns() {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const { view, search } = useApm();
  const location = useLocation();
  return useMemo(() => {
    const servicePath = (service: string) => `${APM_ROUTE}/services/${encodeURIComponent(service)}`;
    return [
      {
        id: 'name',
        header: 'Name',
        sortType: 'string' as const,
        cell: ({ row }: { row: { original: TraceGroup } }) => {
          const g = row.original;
          const params = new URLSearchParams(location.search);
          params.set(APM_URL.transactionName, g.name);
          params.set(APM_URL.transactionType, g.transactionType);
          return (
            <Link className={styles.link} to={{ pathname: prefixRoute(`${servicePath(g.service)}/transactions/view`), search: params.toString() }}>
              {g.name}
            </Link>
          );
        },
      },
      {
        id: 'service',
        header: 'Originating service',
        sortType: 'string' as const,
        cell: ({ row }: { row: { original: TraceGroup } }) => {
          const g = row.original;
          return (
            <CellActions field="ServiceName" fieldLabel="Service" value={g.service} addFilter={(p) => search.addFilters([p])}>
              <Link className={styles.link} to={{ pathname: prefixRoute(`${servicePath(g.service)}/overview`), search: location.search }}>
                {g.service}
              </Link>
              {g.language && <span className={styles.lang}>{g.language}</span>}
            </CellActions>
          );
        },
      },
      {
        id: 'avgMs',
        header: 'Latency (avg.)',
        sortType: numberSort((g) => g.avgMs),
        sortDescFirst: true,
        cell: ({ row }: { row: { original: TraceGroup } }) => <span className={styles.num}>{formatDuration(row.original.avgMs)}</span>,
      },
      {
        id: 'tpm',
        header: 'Traces per minute',
        sortType: numberSort((g) => g.tpm),
        sortDescFirst: true,
        cell: ({ row }: { row: { original: TraceGroup } }) => (
          <span className={styles.num} aria-label={`${row.original.tpm.toFixed(1)} traces per minute`}>
            {formatThroughput(row.original.tpm)}
          </span>
        ),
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
        cell: ({ row }: { row: { original: TraceGroup } }) => (
          <div className={styles.impactTrack} aria-label={`Impact ${Math.round(row.original.impact)} of 100`}>
            <div
              className={styles.impactBar}
              style={{ width: `${Math.max(1, row.original.impact)}%`, background: theme.visualization.getColorByName('blue') }}
            />
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }: { row: { original: TraceGroup } }) => {
          const g = row.original;
          const filters = [...search.filters, makeFilter('ServiceName', g.service, '='), makeFilter('SpanName', g.name, '=')];
          return (
            <IconButton
              name="compass"
              size="sm"
              tooltip="Explore traces in Discover"
              onClick={() => locationService.push(discoverSpansUrl({ view, search: search.search, filters, timeRange: search.timeRange }))}
            />
          );
        },
      },
    ];
  }, [styles, theme, view, search, location.search]);
}

/** Sort nulls last whatever the direction (react-table flips the result for descending). */
function numberSort(pick: (g: TraceGroup) => number | null) {
  return (a: { original: TraceGroup }, b: { original: TraceGroup }) => {
    const x = pick(a.original) ?? -Infinity;
    const y = pick(b.original) ?? -Infinity;
    return x === y ? 0 : x > y ? 1 : -1;
  };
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
  explore: css`
    margin-left: auto;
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
  emptyTitle: css`
    color: ${theme.colors.text.primary};
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  link: css`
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
  num: css`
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
  `,
});

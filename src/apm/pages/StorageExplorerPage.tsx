/**
 * Storage explorer (Kibana's APM Storage explorer, decision P6 option a): what the APM tables
 * (traces, logs, metrics) take on disk, built from ClickHouse system tables. Summary cards, the
 * per-table table and the per-service table (spans, share and an estimated size). The queries need
 * read access to `system.parts` / `system.tables` / `system.columns`: without it the page says so.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Button, Icon, InteractiveTable, LoadingPlaceholder, Tooltip, useStyles2 } from '@grafana/ui';
import { Link, useLocation } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { useApm } from '../ApmContext';
import { Spark } from '../components/Spark';
import { APM_ROUTE } from '../constants';
import {
  columnsQuery,
  dailyQuery,
  serviceCountsQuery,
  serviceTrendQuery,
  tablesQuery,
  ttlQuery,
} from '../contracts/storage';
import { useContract } from '../contracts/useContract';
import { formatRate } from '../format';
import {
  averageRowBytes,
  estimatedBytesPerDay,
  formatBytes,
  formatRatio,
  formatRetention,
  mergeDaily,
  serviceStorage,
  ServiceStorage,
  TableStats,
  totalsOf,
} from '../storage';

const LOADING_KEY = 'storage-explorer';
const NOT_AVAILABLE_TIME = '–';
const PERMISSION_HINT =
  'The Storage explorer reads ClickHouse system tables (system.parts, system.tables, system.columns). Grant the datasource user SELECT on them, for example: GRANT SELECT ON system.parts, system.tables, system.columns TO <user>.';
const ESTIMATE_NOTE =
  'Estimated size = spans x the traces table average row size (bytes on disk / rows). ClickHouse keeps no size per service, so it is approximate: services with wider spans are under-estimated.';
const COLUMNS_NOTE = 'Largest columns of the traces table on disk.';

export function StorageExplorerPage() {
  const styles = useStyles2(getStyles);
  const { config, database, refreshNonce, setLoading, search } = useApm();
  const tracesTable = config.logsTable;
  const range = search.timeRange;
  const uid = config.datasourceUid;
  const tables = useContract(
    useMemo(() => tablesQuery(database, tracesTable), [database, tracesTable]),
    uid,
    range,
    refreshNonce
  );
  const daily = useContract(
    useMemo(() => dailyQuery(database, tracesTable), [database, tracesTable]),
    uid,
    range,
    refreshNonce
  );
  const ttl = useContract(
    useMemo(() => ttlQuery(database, tracesTable), [database, tracesTable]),
    uid,
    range,
    refreshNonce
  );
  const columns = useContract(
    useMemo(() => columnsQuery(database, tracesTable), [database, tracesTable]),
    uid,
    range,
    refreshNonce
  );
  const counts = useContract(
    useMemo(() => serviceCountsQuery(database, tracesTable), [database, tracesTable]),
    uid,
    range,
    refreshNonce
  );
  const running = tables.loading || daily.loading || ttl.loading || columns.loading || counts.loading;
  useEffect(() => setLoading(LOADING_KEY, running), [running, setLoading]);
  useEffect(() => () => setLoading(LOADING_KEY, false), [setLoading]);

  const tableRows = useMemo<TableStats[] | undefined>(
    () => tables.data?.map((t) => ({ ...t, ttlSeconds: ttl.data?.get(t.table) ?? null })),
    [tables.data, ttl.data]
  );

  const systemError = tables.error ?? daily.error ?? ttl.error ?? columns.error;
  if (systemError) {
    return (
      <Alert severity="error" title="Storage information is not available" data-testid="apm-storage-denied">
        <div>{systemError}</div>
        <div>{PERMISSION_HINT}</div>
      </Alert>
    );
  }
  if (!tableRows || !daily.data) {
    return <LoadingPlaceholder text="Loading storage…" data-testid="apm-storage-loading" />;
  }
  const dailyRows = mergeDaily(daily.data);
  const totals = totalsOf(tableRows);
  const perDay = estimatedBytesPerDay(dailyRows);
  const latest = dailyRows[dailyRows.length - 1];
  const traces = tableRows.find((t) => t.table === tracesTable);
  const retention = traces?.ttlSeconds ?? null;

  return (
    <div className={running ? styles.stale : undefined} data-testid="apm-storage">
      <div className={styles.cards}>
        <Card
          testId="apm-storage-total"
          title="Total size on disk"
          value={formatBytes(totals.bytesOnDisk)}
          note={`${totals.rows.toLocaleString()} rows in ${tableRows.length} tables`}
        />
        <Card
          testId="apm-storage-ratio"
          title="Compression"
          value={formatRatio(totals.ratio)}
          note={`${formatBytes(totals.uncompressedBytes)} uncompressed, ${formatBytes(totals.compressedBytes)} compressed`}
        />
        <Card
          testId="apm-storage-daily"
          title="Daily ingest"
          value={latest ? `${latest.rows.toLocaleString()} rows` : NOT_AVAILABLE_TIME}
          note={latest ? `${formatBytes(latest.bytes)} on ${latest.day} (latest day)` : undefined}
        >
          {dailyRows.length > 1 && (
            <Spark
              times={dailyRows.map((d) => Date.parse(`${d.day}T00:00:00Z`))}
              values={dailyRows.map((d) => d.rows)}
            />
          )}
        </Card>
        <Card
          testId="apm-storage-retention"
          title="Retention (traces TTL)"
          value={formatRetention(retention)}
          note={tableRows.map((t) => `${t.table}: ${formatRetention(t.ttlSeconds)}`).join(' · ')}
        />
        <Card
          testId="apm-storage-per-day"
          title="Estimated size per day"
          value={formatBytes(perDay)}
          note={'Average of the full days; × retention gives the steady-state size.'}
        />
      </div>

      <h3 className={styles.heading}>Tables</h3>
      <InteractiveTable columns={tableColumns()} data={tableRows} getRowId={(r: TableStats) => r.table} pageSize={20} />

      <h3 className={styles.heading}>
        Services
        <Tooltip content={ESTIMATE_NOTE}>
          <Icon name="info-circle" size="sm" aria-label={ESTIMATE_NOTE} />
        </Tooltip>
      </h3>
      <ServicesTable counts={counts.data} error={counts.error} avgRowBytes={averageRowBytes(traces)} />

      {columns.data && columns.data.length > 0 && (
        <>
          <h3 className={styles.heading}>
            Largest columns
            <Tooltip content={COLUMNS_NOTE}>
              <Icon name="info-circle" size="sm" aria-label={COLUMNS_NOTE} />
            </Tooltip>
          </h3>
          <InteractiveTable
            columns={[
              { id: 'name', header: 'Column', sortType: 'string' as const },
              { id: 'type', header: 'Type' },
              {
                id: 'compressedBytes',
                header: 'Compressed',
                cell: ({ row }) => formatBytes(row.original.compressedBytes),
                sortType: 'number' as const,
              },
              {
                id: 'uncompressedBytes',
                header: 'Uncompressed',
                cell: ({ row }) => formatBytes(row.original.uncompressedBytes),
                sortType: 'number' as const,
              },
            ]}
            data={columns.data}
            getRowId={(r) => r.name}
          />
        </>
      )}
    </div>
  );
}

function Card(props: { testId: string; title: string; value: string; note?: string; children?: React.ReactNode }) {
  const styles = useStyles2(getStyles);
  return (
    <div className={styles.card} data-testid={props.testId}>
      <div className={styles.cardTitle}>{props.title}</div>
      <div className={styles.cardValue}>{props.value}</div>
      {props.children}
      {props.note && <div className={styles.cardNote}>{props.note}</div>}
    </div>
  );
}

function tableColumns() {
  type Cell = { row: { original: TableStats } };
  return [
    { id: 'table', header: 'Table', sortType: 'string' as const },
    {
      id: 'rows',
      header: 'Rows',
      cell: ({ row }: Cell) => row.original.rows.toLocaleString(),
      sortType: 'number' as const,
    },
    { id: 'parts', header: 'Parts', sortType: 'number' as const },
    {
      id: 'bytesOnDisk',
      header: 'On disk',
      cell: ({ row }: Cell) => formatBytes(row.original.bytesOnDisk),
      sortType: 'number' as const,
    },
    {
      id: 'ratio',
      header: 'Compression',
      cell: ({ row }: Cell) =>
        formatRatio(
          row.original.compressedBytes > 0 ? row.original.uncompressedBytes / row.original.compressedBytes : null
        ),
    },
    { id: 'ttlSeconds', header: 'Retention', cell: ({ row }: Cell) => formatRetention(row.original.ttlSeconds) },
    { id: 'oldest', header: 'Oldest', cell: ({ row }: Cell) => formatTime(row.original.oldest) },
    { id: 'newest', header: 'Newest', cell: ({ row }: Cell) => formatTime(row.original.newest) },
  ];
}

function ServicesTable(props: {
  counts: Array<{ service: string; rows: number }> | undefined;
  error: string | undefined;
  avgRowBytes: number;
}) {
  const styles = useStyles2(getStyles);
  const { config, database, refreshNonce, search } = useApm();
  const location = useLocation();
  const [wantTrend, setWantTrend] = useState(false);
  const trendQuery = useMemo(
    () => (wantTrend ? serviceTrendQuery(database, config.logsTable) : null),
    [wantTrend, database, config.logsTable]
  );
  const trend = useContract(trendQuery, config.datasourceUid, search.timeRange, refreshNonce);
  const rows = useMemo(() => serviceStorage(props.counts ?? [], props.avgRowBytes), [props.counts, props.avgRowBytes]);

  if (props.error) {
    return (
      <Alert severity="error" title="Services could not be counted">
        {props.error}
      </Alert>
    );
  }
  if (!props.counts) {
    return <LoadingPlaceholder text="Counting spans per service…" />;
  }
  if (trend.error) {
    return (
      <Alert severity="error" title="The daily trend could not be loaded">
        {trend.error}
      </Alert>
    );
  }
  return (
    <div data-testid="apm-storage-services">
      <div className={styles.toolbar}>
        <span className={styles.caption}>{rows.length} services · sizes are estimates</span>
        {!wantTrend && (
          <Button
            size="sm"
            variant="secondary"
            icon="graph-bar"
            onClick={() => setWantTrend(true)}
            data-testid="apm-storage-load-trend"
          >
            Load daily trend
          </Button>
        )}
        {wantTrend && trend.loading && <span className={styles.caption}>Loading daily trend…</span>}
      </div>
      <InteractiveTable
        columns={[
          {
            id: 'service',
            header: 'Service',
            sortType: 'string' as const,
            cell: ({ row }: { row: { original: ServiceStorage } }) => (
              <Link
                className={styles.link}
                to={{
                  pathname: prefixRoute(`${APM_ROUTE}/services/${encodeURIComponent(row.original.service)}/overview`),
                  search: location.search,
                }}
              >
                {row.original.service}
              </Link>
            ),
          },
          {
            id: 'rows',
            header: 'Spans',
            sortType: 'number' as const,
            cell: ({ row }: { row: { original: ServiceStorage } }) => row.original.rows.toLocaleString(),
          },
          {
            id: 'share',
            header: 'Share of rows',
            sortType: 'number' as const,
            cell: ({ row }: { row: { original: ServiceStorage } }) => formatRate(row.original.share),
          },
          {
            id: 'estimatedBytes',
            header: 'Estimated size',
            sortType: 'number' as const,
            cell: ({ row }: { row: { original: ServiceStorage } }) => `~${formatBytes(row.original.estimatedBytes)}`,
          },
          {
            id: 'trend',
            header: 'Spans per day',
            disableGrow: true,
            cell: ({ row }: { row: { original: ServiceStorage } }) => {
              const values = trend.data?.byService.get(row.original.service);
              return trend.data && values ? <Spark times={trend.data.times} values={values} /> : null;
            },
          },
        ]}
        data={rows}
        getRowId={(r: ServiceStorage) => r.service}
        pageSize={25}
      />
    </div>
  );
}

function formatTime(seconds: number | null): string {
  return seconds === null ? NOT_AVAILABLE_TIME : new Date(seconds * 1000).toISOString().replace('T', ' ').slice(0, 16);
}

const getStyles = (theme: GrafanaTheme2) => ({
  cards: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: ${theme.spacing(1.5)};
    margin-bottom: ${theme.spacing(2)};
  `,
  card: css`
    padding: ${theme.spacing(1.5)};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.secondary};
  `,
  cardTitle: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  cardValue: css`
    font-size: ${theme.typography.h3.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  cardNote: css`
    margin-top: ${theme.spacing(0.5)};
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    overflow-wrap: anywhere;
  `,
  heading: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    margin: ${theme.spacing(2)} 0 ${theme.spacing(1)};
  `,
  toolbar: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    margin-bottom: ${theme.spacing(1)};
  `,
  caption: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  link: css`
    color: ${theme.colors.text.link};
  `,
  stale: css`
    opacity: 0.6;
  `,
});

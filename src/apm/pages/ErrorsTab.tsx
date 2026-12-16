/**
 * Service Errors tab (feature 9; behaviour-waterfall-errors.md APM-ERRORS-01): the failed
 * transaction rate and the error occurrences charts, the error groups table with sparklines and
 * search, and the errors from logs when a logs view is configured (logs.md APM-LOGS-11).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { dateTime, GrafanaTheme2 } from '@grafana/data';
import { Alert, Badge, IconButton, Input, InteractiveTable, useStyles2, useTheme2 } from '@grafana/ui';
import { locationService } from '@grafana/runtime';
import { Link, useLocation } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { buildAppPageUrl } from '../../state/sharedSearch';
import { makeFilter } from '../../sql/filters';
import { useApm } from '../ApmContext';
import { ApmChart } from '../components/ApmChart';
import { Spark } from '../components/Spark';
import { APM_ROUTE, APM_URL } from '../constants';
import {
  errorDistributionQuery,
  errorGroupSparklinesQuery,
  errorGroupsQuery,
  spanErrorKeysQuery,
  ERROR_GROUP_LIMIT,
  ErrorGroup,
  failedRateQuery,
  fillBuckets,
  messageTitle,
  shortGroupId,
} from '../contracts/errors';
import { dedupeLogErrors, ErrorLogGroup, errorLogGroupsQuery, LOG_ERROR_SEVERITY } from '../contracts/logs';
import { useContract } from '../contracts/useContract';
import { ApmScope, discoverSpansUrl } from '../handoff';
import { bucketSeconds, CHART_BUCKETS, rangeSecondsOf, SPARKLINE_BUCKETS } from '../sql/buckets';
import { useLogsScope } from '../state/useLogsScope';

const GROUP_PAGE_SIZE = 10;
/** Sparklines are fetched for at most this many groups. */
const SPARKLINE_GROUPS = 50;
/** Bars on the occurrences chart (Kibana draws a few dozen). */
const OCCURRENCE_BUCKETS = 30;
const FAILED_ONLY = 'StatusCode:Error';

const FAILED_HELP =
  'The percentage of failed transactions for the service: spans with status Error. HTTP 4xx responses are failures only when the instrumentation marks them as errors.';
const GROUP_ID_HELP =
  'The first characters of the error group id. A group is every exception with the same type and the same stack frames (function names, no line numbers).';
const SOURCE_NOTE =
  'Errors are the exception events of raw spans (spanmetrics carry none). Spans that fail without recording an exception are failed transactions, not error groups.';

export function ErrorsTab({ service }: { service: string }) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const { config, view, database, conditions, search, refreshNonce, setLoading } = useApm();
  const { timeRange } = search;
  const rangeSeconds = rangeSecondsOf(timeRange);
  const chartBucket = bucketSeconds(rangeSeconds, OCCURRENCE_BUCKETS);
  const base = { database, tracesTable: config.logsTable, service, conditions };

  const groups = useContract(errorGroupsQuery(base), config.datasourceUid, timeRange, refreshNonce);
  const groupIds = (groups.data ?? []).slice(0, SPARKLINE_GROUPS).map((g) => g.groupId);
  const sparkBucket = bucketSeconds(rangeSeconds, SPARKLINE_BUCKETS);
  const spark = useContract(
    groupIds.length > 0 ? errorGroupSparklinesQuery({ ...base, groupIds, bucketSeconds: sparkBucket }) : null,
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  const occurrences = useContract(
    errorDistributionQuery({ ...base, bucketSeconds: chartBucket }),
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  const failed = useContract(
    failedRateQuery({ ...base, bucketSeconds: bucketSeconds(rangeSeconds, CHART_BUCKETS) }),
    config.datasourceUid,
    timeRange,
    refreshNonce
  );

  const loading = groups.loading || spark.loading || occurrences.loading || failed.loading;
  useEffect(() => setLoading('errors', loading), [loading, setLoading]);
  useEffect(() => () => setLoading('errors', false), [setLoading]);

  const scope = errorScope({ view, search: search.search, filters: search.filters, timeRange, service });
  const onBrush = (from: number, to: number) => {
    const f = dateTime(from);
    const t = dateTime(to);
    search.setTimeRange({ from: f, to: t, raw: { from: f, to: t } });
  };
  const bars = fillBuckets(
    occurrences.data ?? [],
    timeRange.from.valueOf(),
    timeRange.to.valueOf(),
    chartBucket * 1000
  );
  const total = (occurrences.data ?? []).reduce((a, p) => a + p.count, 0);
  const discover = (
    <IconButton
      name="compass"
      size="sm"
      tooltip="Open failed spans in Discover"
      onClick={() => go(discoverSpansUrl(scope))}
    />
  );

  const error = groups.error ?? occurrences.error ?? failed.error;
  if (error) {
    return (
      <Alert severity="error" title="The errors could not be loaded">
        {error}
      </Alert>
    );
  }
  return (
    <div className={styles.page} data-testid="apm-errors">
      <div className={styles.charts}>
        <ApmChart
          data-testid="apm-chart-failed-rate"
          title="Failed transaction rate"
          series={[
            {
              name: 'Failed transaction rate (avg.)',
              color: theme.visualization.getColorByName('red'),
              points: (failed.data ?? []).map((p) => ({ time: p.time, value: p.rate })),
            },
          ]}
          format="percent"
          timeRange={timeRange}
          bucketMs={bucketSeconds(rangeSeconds, CHART_BUCKETS) * 1000}
          onBrush={onBrush}
          loading={failed.loading}
          note={FAILED_HELP}
          actions={discover}
        />
        <ApmChart
          data-testid="apm-chart-error-occurrences"
          title={total > 0 ? `Error occurrences (${total.toLocaleString('en-US')})` : 'Error occurrences'}
          chartType="bar"
          series={[
            {
              name: 'Occurrences',
              color: theme.visualization.getColorByName('red'),
              points: bars.map((p) => ({ time: p.time, value: p.count })),
            },
          ]}
          format="count"
          timeRange={timeRange}
          bucketMs={chartBucket * 1000}
          onBrush={onBrush}
          loading={occurrences.loading}
          note={SOURCE_NOTE}
          actions={discover}
        />
      </div>
      <GroupsPanel
        groups={groups.data}
        loading={groups.loading}
        spark={spark.data}
        sparkBucketMs={sparkBucket * 1000}
        service={service}
      />
      <ErrorLogsPanel service={service} />
    </div>
  );
}

interface GroupsProps {
  groups: ErrorGroup[] | undefined;
  loading: boolean;
  spark: Map<string, Array<{ time: number; count: number }>> | undefined;
  sparkBucketMs: number;
  service: string;
}

/** APM-ERRORS-01: groups, occurrences desc, client-side search on message and type. */
function GroupsPanel({ groups, loading, spark, sparkBucketMs, service }: GroupsProps) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const location = useLocation();
  const { search } = useApm();
  const { timeRange } = search;
  const [query, setQuery] = useState('');
  const rows = useMemo(() => filterGroups(groups ?? [], query), [groups, query]);
  const errorsPath = `${APM_ROUTE}/services/${encodeURIComponent(service)}/errors`;

  const columns = useMemo(() => {
    type Cell = { row: { original: ErrorGroup } };
    return [
      {
        id: 'groupId',
        header: 'Group ID',
        sortType: 'string' as const,
        cell: ({ row }: Cell) => (
          <Link
            className={styles.link}
            to={{ pathname: prefixRoute(`${errorsPath}/${row.original.groupId}`), search: location.search }}
            data-testid="apm-error-group-link"
          >
            {shortGroupId(row.original.groupId)}
          </Link>
        ),
      },
      {
        id: 'type',
        header: 'Type',
        sortType: 'string' as const,
        cell: ({ row }: Cell) => <span>{row.original.type || '–'}</span>,
      },
      {
        id: 'message',
        header: 'Error message',
        disableGrow: false,
        cell: ({ row }: Cell) => (
          <Link
            className={styles.message}
            to={{ pathname: prefixRoute(`${errorsPath}/${row.original.groupId}`), search: location.search }}
            title={row.original.message}
          >
            {messageTitle(row.original.message)}
          </Link>
        ),
      },
      {
        id: 'handled',
        header: 'Unhandled',
        cell: ({ row }: Cell) => (row.original.handled ? null : <Badge text="unhandled" color="red" />),
      },
      {
        id: 'lastSeen',
        header: 'Last seen',
        sortType: (a: { original: ErrorGroup }, b: { original: ErrorGroup }) =>
          a.original.lastSeen - b.original.lastSeen,
        sortDescFirst: true,
        cell: ({ row }: Cell) => (
          <span title={dateTime(row.original.lastSeen).format()}>{dateTime(row.original.lastSeen).fromNow()}</span>
        ),
      },
      {
        id: 'occurrences',
        header: 'Occurrences',
        sortType: (a: { original: ErrorGroup }, b: { original: ErrorGroup }) =>
          a.original.occurrences - b.original.occurrences,
        sortDescFirst: true,
        cell: ({ row }: Cell) => {
          const pts = fillBuckets(
            spark?.get(row.original.groupId) ?? [],
            timeRange.from.valueOf(),
            timeRange.to.valueOf(),
            sparkBucketMs
          );
          return (
            <div className={styles.metric}>
              <Spark
                times={pts.map((p) => p.time)}
                values={pts.map((p) => p.count)}
                color={theme.visualization.getColorByName('red')}
              />
              <span>{row.original.occurrences.toLocaleString('en-US')} occ.</span>
            </div>
          );
        },
      },
    ];
  }, [spark, sparkBucketMs, timeRange, errorsPath, location.search, styles, theme]);

  return (
    <div className={styles.panel} data-testid="apm-error-groups">
      <div className={styles.panelHeader}>
        <h3 className={styles.panelTitle}>Errors</h3>
        <IconButton name="info-circle" size="sm" tooltip={GROUP_ID_HELP} />
        {groups && groups.length > ERROR_GROUP_LIMIT && (
          <span className={styles.note}>Showing the first {ERROR_GROUP_LIMIT} groups</span>
        )}
      </div>
      <Input
        className={styles.search}
        placeholder="Search errors by message or type"
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        data-testid="apm-errors-search"
      />
      <div className={loading ? styles.stale : undefined}>
        {groups && rows.length === 0 ? (
          <div className={styles.empty}>No errors found</div>
        ) : (
          <InteractiveTable
            columns={columns}
            data={rows.slice(0, ERROR_GROUP_LIMIT)}
            getRowId={(g: ErrorGroup) => g.groupId}
            pageSize={GROUP_PAGE_SIZE}
            initialSortBy={[{ id: 'occurrences', desc: true }]}
          />
        )}
      </div>
    </div>
  );
}

/**
 * APM-LOGS-11: error logs of the service grouped by exception type (contracts/logs.ts), shown only
 * when a logs view is set. Groups whose sample span already has that exception are "Log + span
 * event": they are the same failure as a group above, not a second one.
 */
function ErrorLogsPanel({ service }: { service: string }) {
  const styles = useStyles2(getStyles);
  const location = useLocation();
  const { config, database, search, refreshNonce } = useApm();
  const logsScope = useLogsScope();
  const logsView = logsScope.view;
  const groups = useContract(
    logsView ? errorLogGroupsQuery({ view: logsView, conditions: logsScope.conditions, service, roles: logsScope.roles }) : null,
    logsView?.datasourceUid ?? config.datasourceUid,
    search.timeRange,
    refreshNonce
  );
  const spanKeys = useContract(
    groups.data
      ? spanErrorKeysQuery({
          database,
          tracesTable: config.logsTable,
          spans: groups.data.map((g) => ({ traceId: g.sampleTraceId, spanId: g.sampleSpanId })),
        })
      : null,
    config.datasourceUid,
    search.timeRange,
    refreshNonce
  );
  const split = useMemo(() => dedupeLogErrors(groups.data ?? [], spanKeys.data ?? new Set()), [groups.data, spanKeys.data]);
  if (!logsView) {
    return null;
  }
  const discoverUrl = buildAppPageUrl('logs', {
    search: `${logsScope.roles.severityNumber} >= ${LOG_ERROR_SEVERITY}`,
    filters: [makeFilter(logsView.columns.serviceName, service, '=')],
    timeRange: search.timeRange,
    viewId: logsView.id,
    columns: [],
  });
  const rows = [...split.kept, ...split.both];
  const alsoSpan = new Set(split.both);
  return (
    <div className={styles.panel} data-testid="apm-error-logs">
      <div className={styles.panelHeader}>
        <h3 className={styles.panelTitle}>Errors from logs</h3>
        <span className={styles.note}>
          Logs at severity ERROR or above, or with an exception type, grouped by type. Groups flagged “Log + span event” are
          already counted in the groups above.
        </span>
        <IconButton name="compass" size="sm" tooltip="Open in Discover" onClick={() => go(discoverUrl)} />
      </div>
      {groups.error ? (
        <Alert severity="error" title="The error logs could not be loaded">
          {groups.error}
        </Alert>
      ) : rows.length === 0 ? (
        <div className={styles.empty}>{groups.loading ? '' : 'No errors from logs found'}</div>
      ) : (
        <InteractiveTable
          columns={[
            {
              id: 'message',
              header: 'Exception message',
              cell: ({ row }: { row: { original: ErrorLogGroup } }) => {
                const text = row.original.message || row.original.type;
                return <span title={text}>{messageTitle(text)}</span>;
              },
            },
            {
              id: 'type',
              header: 'Type',
              cell: ({ row }: { row: { original: ErrorLogGroup } }) => <span title={row.original.type}>{row.original.type || '–'}</span>,
            },
            {
              id: 'count',
              header: 'Occurrences',
              cell: ({ row }: { row: { original: ErrorLogGroup } }) => <span>{row.original.count}</span>,
            },
            {
              id: 'source',
              header: 'Source',
              cell: ({ row }: { row: { original: ErrorLogGroup } }) => <span>{alsoSpan.has(row.original) ? 'Log + span event' : 'Log'}</span>,
            },
            {
              id: 'time',
              header: 'Last seen',
              cell: ({ row }: { row: { original: ErrorLogGroup } }) =>
                row.original.sampleTraceId ? (
                  <Link
                    className={styles.link}
                    to={{
                      pathname: prefixRoute(`${APM_ROUTE}/traces/${row.original.sampleTraceId}`),
                      search: traceSearch(location.search, row.original.sampleSpanId),
                    }}
                  >
                    {dateTime(row.original.lastSeen).format('YYYY-MM-DD HH:mm:ss')}
                  </Link>
                ) : (
                  <span>{dateTime(row.original.lastSeen).format('YYYY-MM-DD HH:mm:ss')}</span>
                ),
            },
          ]}
          data={rows}
          getRowId={(g: ErrorLogGroup) => `${g.service}-${g.type}`}
          pageSize={GROUP_PAGE_SIZE}
        />
      )}
    </div>
  );
}

/** Groups matching the search text in their message or type (case-insensitive). */
export function filterGroups(groups: ErrorGroup[], query: string): ErrorGroup[] {
  const q = query.trim().toLowerCase();
  return q ? groups.filter((g) => `${g.message} ${g.type}`.toLowerCase().includes(q)) : groups;
}

/** Scope of the failed spans of a service: the user's search narrowed to status Error. */
export function errorScope(scope: Omit<ApmScope, 'transactionsOnly'>): ApmScope {
  const user = scope.search.trim();
  return { ...scope, search: user ? `(${user}) and ${FAILED_ONLY}` : FAILED_ONLY };
}

/** The current query string with the span to open on the trace page. */
export function traceSearch(search: string, spanId: string): string {
  const params = new URLSearchParams(search);
  if (spanId) {
    params.set(APM_URL.spanId, spanId);
  }
  return params.toString();
}

function go(url: string) {
  locationService.push(url);
}

export const getStyles = (theme: GrafanaTheme2) => ({
  page: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(2)};
    padding-top: ${theme.spacing(1)};
  `,
  charts: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: ${theme.spacing(2)};
    @media (max-width: 1000px) {
      grid-template-columns: minmax(0, 1fr);
    }
  `,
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
  note: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  search: css`
    margin-bottom: ${theme.spacing(1)};
    max-width: 420px;
  `,
  link: css`
    color: ${theme.colors.text.link};
    font-family: ${theme.typography.fontFamilyMonospace};
  `,
  message: css`
    color: ${theme.colors.text.link};
    display: block;
    max-width: 520px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
  metric: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    white-space: nowrap;
  `,
  nowrap: css`
    white-space: nowrap;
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

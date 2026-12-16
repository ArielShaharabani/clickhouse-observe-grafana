/**
 * Service Logs tab (feature 20; docs/spec/apm/logs.md APM-LOGS-02..04, 08): the service's logs in
 * the APM time range and search, as a volume histogram by normalised level plus either the log
 * events (Grafana's Logs panel) or log patterns. "Open in Discover" carries the same scope to the
 * logs data view for everything else (columns, field stats, saved searches).
 */
import React, { useEffect, useMemo } from 'react';
import { css } from '@emotion/css';
import { dateTime, GrafanaTheme2 } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import { Alert, Button, Combobox, InteractiveTable, Tooltip, useStyles2, useTheme2 } from '@grafana/ui';
import { makeFilter } from '../../sql/filters';
import { buildAppPageUrl } from '../../state/sharedSearch';
import { DataView } from '../../types';
import { useApm } from '../ApmContext';
import { ApmChart, ApmSeries } from '../components/ApmChart';
import { LogsPanel } from '../components/LogsPanel';
import { Spark } from '../components/Spark';
import { APM_URL } from '../constants';
import {
  LOG_EVENTS_LIMIT,
  LOG_LEVELS,
  LogLevel,
  LogPattern,
  logEventsQuery,
  logPatternsQuery,
  LogsScope,
  logVolumeQuery,
  sharedWithLogs,
} from '../contracts/logs';
import { useContract } from '../contracts/useContract';
import { bucketSeconds, CHART_BUCKETS, rangeSecondsOf } from '../sql/buckets';
import { useLogsScope } from '../state/useLogsScope';

type LogsMode = 'events' | 'patterns';

const MODES: Array<{ value: LogsMode; label: string }> = [
  { value: 'events', label: 'Log events' },
  { value: 'patterns', label: 'Log patterns' },
];
const EVENTS_HEIGHT = 560;
const PATTERNS_PAGE_SIZE = 25;
/** Grafana's log-level colours (as the Logs panel draws them). */
const LEVEL_COLORS: Record<LogLevel, string> = {
  fatal: 'purple',
  error: 'red',
  warn: 'yellow',
  info: 'green',
  debug: 'blue',
  trace: 'light-blue',
  unknown: 'gray',
};

export function ServiceLogsTab({ service }: { service: string }) {
  const styles = useStyles2(getStyles);
  const { config, search, refreshNonce, setLoading } = useApm();
  const logs = useLogsScope();
  const mode: LogsMode = search.get(APM_URL.logMode) === 'patterns' ? 'patterns' : 'events';
  const { timeRange } = search;
  const bucket = bucketSeconds(rangeSecondsOf(timeRange), CHART_BUCKETS);
  const scope: LogsScope | null = logs.view ? { view: logs.view, conditions: logs.conditions, service, roles: logs.roles } : null;
  const uid = logs.view?.datasourceUid ?? config.datasourceUid;

  const volume = useContract(scope ? logVolumeQuery(scope, bucket) : null, uid, timeRange, refreshNonce);
  const events = useContract(scope && mode === 'events' ? logEventsQuery(scope) : null, uid, timeRange, refreshNonce);
  const range = { from: timeRange.from.valueOf(), to: timeRange.to.valueOf() };
  const patterns = useContract(scope && mode === 'patterns' ? logPatternsQuery(scope, range) : null, uid, timeRange, refreshNonce);

  const loading = volume.loading || events.loading || patterns.loading;
  useEffect(() => setLoading('logs', loading), [loading, setLoading]);
  useEffect(() => () => setLoading('logs', false), [setLoading]);

  if (!logs.view) {
    return (
      <Alert severity="info" title="No logs data view">
        APM shows logs from a data view on the collector&apos;s logs table. Pick one under Configuration &gt; APM, or add a
        logs pipeline to the collector.
      </Alert>
    );
  }
  const error = volume.error ?? events.error ?? patterns.error;
  const logsView = logs.view;
  const onDiscover = () => locationService.push(discoverLogsUrl(logsView, service, search));
  return (
    <div className={styles.page} data-testid="apm-service-logs">
      <div className={styles.toolbar}>
        <Combobox
          aria-label="Logs mode"
          width={20}
          value={mode}
          options={MODES}
          onChange={(o) => search.setApm({ [APM_URL.logMode]: o.value === 'events' ? undefined : o.value })}
        />
        <Button size="sm" variant="secondary" icon="compass" onClick={onDiscover}>
          Open in Discover
        </Button>
        <ScopeNotes searchError={logs.searchError} droppedPills={logs.droppedPills} />
      </div>
      {error && (
        <Alert severity="error" title="Logs could not be loaded">
          {error}
        </Alert>
      )}
      <VolumeChart points={volume.data} loading={volume.loading} bucketSeconds={bucket} />
      {mode === 'events' ? (
        <EventsView events={events.data} loading={events.loading} service={service} />
      ) : (
        <PatternsTable patterns={patterns.data} loading={patterns.loading} />
      )}
    </div>
  );
}

function VolumeChart({ points, loading, bucketSeconds: bucket }: { points?: Array<{ time: number; level: LogLevel; count: number }>; loading: boolean; bucketSeconds: number }) {
  const theme = useTheme2();
  const { search } = useApm();
  const series = useMemo<ApmSeries[]>(() => {
    const byLevel = new Map<LogLevel, Array<{ time: number; value: number }>>();
    for (const p of points ?? []) {
      byLevel.set(p.level, [...(byLevel.get(p.level) ?? []), { time: p.time, value: p.count }]);
    }
    return LOG_LEVELS.filter((l) => byLevel.has(l)).map((l) => ({
      name: l,
      color: theme.visualization.getColorByName(LEVEL_COLORS[l]),
      points: byLevel.get(l)!,
    }));
  }, [points, theme]);
  return (
    <ApmChart
      data-testid="apm-logs-volume"
      title="Log volume"
      note="Logs per bucket by level: the OTel severity number, or the severity text when the SDK sends none."
      chartType="bar"
      series={series}
      format="count"
      timeRange={search.timeRange}
      bucketMs={bucket * 1000}
      loading={loading}
      onBrush={(from, to) => {
        const f = dateTime(from);
        const t = dateTime(to);
        search.setTimeRange({ from: f, to: t, raw: { from: f, to: t } });
      }}
    />
  );
}

function EventsView({ events, loading, service }: { events?: Parameters<typeof LogsPanel>[0]['events']; loading: boolean; service: string }) {
  const styles = useStyles2(getStyles);
  const { search } = useApm();
  if (events && events.length === 0) {
    return <div className={styles.empty}>{`No logs for ${service} match this search and time range.`}</div>;
  }
  return (
    <div className={loading ? styles.stale : undefined}>
      {events && events.length === LOG_EVENTS_LIMIT && (
        <div className={styles.note}>{`Newest ${LOG_EVENTS_LIMIT} log events. Open in Discover for all of them.`}</div>
      )}
      <LogsPanel events={events ?? []} timeRange={search.timeRange} order="desc" height={EVENTS_HEIGHT} />
    </div>
  );
}

function PatternsTable({ patterns, loading }: { patterns?: LogPattern[]; loading: boolean }) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const columns = useMemo(
    () => [
      {
        id: 'pattern',
        header: 'Pattern',
        cell: ({ row }: { row: { original: LogPattern } }) => (
          <code className={styles.pattern}>{row.original.pattern || '(empty body)'}</code>
        ),
      },
      { id: 'count', header: 'Events', sortType: 'number' as const, sortDescFirst: true },
      {
        id: 'change',
        header: 'Change type',
        cell: ({ row }: { row: { original: LogPattern } }) => (row.original.change === 'spike' ? 'Spike' : 'Other'),
      },
      {
        id: 'changeAt',
        header: 'Change at',
        cell: ({ row }: { row: { original: LogPattern } }) =>
          row.original.changeAt === undefined ? '-' : dateTime(row.original.changeAt).format('YYYY-MM-DD HH:mm:ss'),
      },
      {
        id: 'timeline',
        header: 'Timeline',
        cell: ({ row }: { row: { original: LogPattern } }) => (
          <Spark
            times={row.original.timeline.map((_, i) => i)}
            values={row.original.timeline}
            color={theme.visualization.getColorByName(row.original.change === 'spike' ? 'red' : 'blue')}
          />
        ),
      },
    ],
    [styles, theme]
  );
  if (patterns && patterns.length === 0) {
    return <div className={styles.empty}>No log patterns in this time range.</div>;
  }
  return (
    <div className={loading ? styles.stale : undefined} data-testid="apm-logs-patterns">
      <InteractiveTable
        columns={columns}
        data={patterns ?? []}
        getRowId={(p: LogPattern) => p.pattern}
        pageSize={PATTERNS_PAGE_SIZE}
        initialSortBy={[{ id: 'count', desc: true }]}
      />
    </div>
  );
}

function ScopeNotes({ searchError, droppedPills }: { searchError: string | null; droppedPills: number }) {
  const styles = useStyles2(getStyles);
  const notes = [
    searchError ? 'The search uses fields the logs table does not have, so it is not applied to logs.' : '',
    droppedPills > 0 ? `${droppedPills} filter${droppedPills > 1 ? 's' : ''} on span fields not applied to logs.` : '',
  ].filter(Boolean);
  if (notes.length === 0) {
    return null;
  }
  return (
    <Tooltip content={notes.join(' ')}>
      <span className={styles.warn}>{notes.length === 1 ? notes[0] : `${notes.length} search notes`}</span>
    </Tooltip>
  );
}

/** Discover on the logs view with the service pill plus the search and the pills that fit logs. */
export function discoverLogsUrl(view: DataView, service: string, search: ReturnType<typeof useApm>['search']): string {
  const filters = [
    ...search.filters.filter((f) => sharedWithLogs(f.field, view)),
    makeFilter(view.columns.serviceName, service, '='),
  ];
  return buildAppPageUrl('logs', { search: search.search, filters, timeRange: search.timeRange, viewId: view.id, columns: [] });
}

const getStyles = (theme: GrafanaTheme2) => ({
  page: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1.5)};
    padding-top: ${theme.spacing(1)};
  `,
  toolbar: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
  warn: css`
    color: ${theme.colors.warning.text};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  note: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    margin-bottom: ${theme.spacing(0.5)};
  `,
  pattern: css`
    white-space: pre-wrap;
    word-break: break-word;
    font-size: ${theme.typography.bodySmall.fontSize};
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
});

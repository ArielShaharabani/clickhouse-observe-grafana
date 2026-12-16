/**
 * Overview "Errors" panel (D4): the top error groups of the service, from the Errors tab's own
 * contracts (same SQL, so the same numbers) plus the error logs that are not already a span group.
 */
import React, { useMemo } from 'react';
import { dateTime } from '@grafana/data';
import { useStyles2, useTheme2 } from '@grafana/ui';
import { Link, useLocation } from 'react-router-dom';
import { prefixRoute } from '../../../utils/utils.routing';
import { useApm } from '../../ApmContext';
import { APM_ROUTE } from '../../constants';
import { errorGroupSparklinesQuery, errorGroupsQuery, fillBuckets, spanErrorKeysQuery } from '../../contracts/errors';
import { dedupeLogErrors, errorLogGroupsQuery } from '../../contracts/logs';
import { useContract } from '../../contracts/useContract';
import { traceSearch } from '../../pages/ErrorsTab';
import { bucketSeconds, rangeSecondsOf, SPARKLINE_BUCKETS } from '../../sql/buckets';
import { useLogsScope } from '../../state/useLogsScope';
import { Spark, SPARK_COMPACT_WIDTH } from '../Spark';
import { getPanelStyles, LOADING_TEXT, OverviewPanel } from './OverviewPanel';
import { ErrorRow, PANEL_ROWS, topErrorRows } from './overviewRows';

export function ErrorsPanel({ service }: { service: string }) {
  const styles = useStyles2(getPanelStyles);
  const theme = useTheme2();
  const location = useLocation();
  const { config, database, conditions, search, refreshNonce } = useApm();
  const { timeRange } = search;
  const base = { database, tracesTable: config.logsTable, service, conditions };

  const groups = useContract(errorGroupsQuery(base), config.datasourceUid, timeRange, refreshNonce);
  const logsScope = useLogsScope();
  const logsView = logsScope.view;
  const logGroups = useContract(
    logsView
      ? errorLogGroupsQuery({ view: logsView, conditions: logsScope.conditions, service, roles: logsScope.roles })
      : null,
    logsView?.datasourceUid ?? config.datasourceUid,
    timeRange,
    refreshNonce
  );
  const spanKeys = useContract(
    logGroups.data
      ? spanErrorKeysQuery({
          database,
          tracesTable: config.logsTable,
          traceIds: logGroups.data.map((g) => g.sampleTraceId),
        })
      : null,
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  const rows = useMemo(() => {
    if (!groups.data) {
      return undefined;
    }
    // Log groups wait for their dedupe: a log error that is also a span group must not show twice.
    const logsOnly = logsView && spanKeys.data ? dedupeLogErrors(logGroups.data ?? [], spanKeys.data).kept : [];
    return topErrorRows(groups.data, logsOnly, PANEL_ROWS);
  }, [groups.data, logGroups.data, spanKeys.data, logsView]);

  const sparkBucket = bucketSeconds(rangeSecondsOf(timeRange), SPARKLINE_BUCKETS);
  const groupIds = (rows ?? []).flatMap((r) => (r.groupId ? [r.groupId] : []));
  const spark = useContract(
    groupIds.length > 0 ? errorGroupSparklinesQuery({ ...base, groupIds, bucketSeconds: sparkBucket }) : null,
    config.datasourceUid,
    timeRange,
    refreshNonce
  );

  const errorsPath = `${APM_ROUTE}/services/${encodeURIComponent(service)}/errors`;
  const link = (r: ErrorRow) =>
    r.groupId
      ? { pathname: prefixRoute(`${errorsPath}/${r.groupId}`), search: location.search }
      : r.traceId
        ? {
            pathname: prefixRoute(`${APM_ROUTE}/traces/${r.traceId}`),
            search: traceSearch(location.search, r.spanId ?? ''),
          }
        : undefined;

  const loading = groups.loading || logGroups.loading || spanKeys.loading;
  const empty = !rows ? (loading ? LOADING_TEXT : undefined) : rows.length === 0 ? 'No errors found' : undefined;
  return (
    <OverviewPanel
      data-testid="apm-overview-errors"
      title="Errors"
      viewAll={{ label: 'View errors', to: { pathname: prefixRoute(errorsPath), search: location.search } }}
      loading={loading}
      error={groups.error}
      empty={empty}
    >
      {(rows ?? []).map((r) => {
        const to = link(r);
        const pts = fillBuckets(
          spark.data?.get(r.groupId ?? '') ?? [],
          timeRange.from.valueOf(),
          timeRange.to.valueOf(),
          sparkBucket * 1000
        );
        return (
          <div className={styles.row} key={r.key} data-testid="apm-overview-error-row">
            <div className={styles.label}>
              {to ? (
                <Link className={styles.link} to={to} title={r.title}>
                  {r.title}
                </Link>
              ) : (
                <span className={styles.link} title={r.title}>
                  {r.title}
                </span>
              )}
              <span className={styles.sub} title={dateTime(r.lastSeen).format()}>
                {[r.type, r.source === 'log' ? 'log' : undefined, dateTime(r.lastSeen).fromNow()]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <div className={styles.figures}>
              {r.groupId && (
                <Spark
                  times={pts.map((p) => p.time)}
                  values={pts.map((p) => p.count)}
                  color={theme.visualization.getColorByName('red')}
                  width={SPARK_COMPACT_WIDTH}
                />
              )}
              <span className={styles.figure}>{r.occurrences.toLocaleString('en-US')} occ.</span>
            </div>
          </div>
        );
      })}
    </OverviewPanel>
  );
}

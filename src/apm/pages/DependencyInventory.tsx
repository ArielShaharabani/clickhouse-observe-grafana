/**
 * Dependencies inventory (feature 11; APM-DEPMAP-01): every backend the services call (database,
 * cache, queue, external host) with latency, throughput, failed rate and impact, a sparkline each.
 * A name opens the dependency page; Discover is one click away on the exit spans.
 */
import React, { useCallback, useEffect, useMemo } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Icon, LoadingPlaceholder, Tooltip, useStyles2 } from '@grafana/ui';
import { useLocation } from 'react-router-dom';
import { useApm } from '../ApmContext';
import { DependencyName } from '../components/DependencyName';
import { ComparisonSelect } from '../components/ComparisonSelect';
import { DependencyTable, PreviousDependencies } from '../components/DependencyTable';
import { RowActions } from '../components/RowActions';
import { dependencyInventoryQuery, dependencySeriesQuery, DependencyRow } from '../contracts/dependencies';
import { APPROXIMATE_NOTE, isProbeRange } from '../contracts/probe';
import { useContract } from '../contracts/useContract';
import { bucketSeconds, rangeSecondsOf, SPARKLINE_BUCKETS } from '../sql/buckets';
import { APM_URL } from '../constants';
import { comparisonOf, shiftRange } from './ServicePage';
import { dependencyLink } from './dependencyLinks';

/** Sparklines are fetched for the highest-impact dependencies only. */
const SPARKLINE_DEPENDENCIES = 100;

export const DEPENDENCY_SOURCE_NOTE =
  'From raw spans: client and producer spans named by what they call. Spanmetrics have no destination, and the service graph cannot take filters or leave out browser spans.';

export function DependencyInventory() {
  const styles = useStyles2(getStyles);
  const location = useLocation();
  const { config, database, conditions, search, refreshNonce, setLoading } = useApm();
  const { timeRange } = search;
  const rangeSeconds = rangeSecondsOf(timeRange);
  const base = { database, tracesTable: config.logsTable, conditions };
  const table = useContract(dependencyInventoryQuery({ ...base, rangeSeconds }), config.datasourceUid, timeRange, refreshNonce);
  const rows = useMemo(() => [...(table.data ?? [])].sort((a, b) => b.impact - a.impact), [table.data]);
  const bucket = bucketSeconds(rangeSeconds, SPARKLINE_BUCKETS);
  const sourceNote = isProbeRange(rangeSeconds) ? DEPENDENCY_SOURCE_NOTE + APPROXIMATE_NOTE : DEPENDENCY_SOURCE_NOTE;
  const destinations = rows.slice(0, SPARKLINE_DEPENDENCIES).map((r) => r.name);
  const spark = useContract(
    destinations.length > 0
      ? dependencySeriesQuery({ ...base, bucketSeconds: bucket, by: 'dependency', scope: { destinations }, rangeSeconds })
      : null,
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  // The previous period: the same contracts on the shifted range (same duration, so the same probe mode); only when comparison is on.
  const comparison = comparisonOf(search.get(APM_URL.comparison), timeRange);
  const previousRange = useMemo(() => shiftRange(timeRange, comparison.seconds), [timeRange, comparison.seconds]);
  const previousTable = useContract(
    comparison.seconds > 0 ? dependencyInventoryQuery({ ...base, rangeSeconds }) : null,
    config.datasourceUid,
    previousRange,
    refreshNonce
  );
  const previousSpark = useContract(
    comparison.seconds > 0 && destinations.length > 0
      ? dependencySeriesQuery({ ...base, bucketSeconds: bucket, by: 'dependency', scope: { destinations }, rangeSeconds })
      : null,
    config.datasourceUid,
    previousRange,
    refreshNonce
  );
  const previous = useMemo<PreviousDependencies | undefined>(
    () =>
      comparison.seconds > 0
        ? { seconds: comparison.seconds, rows: new Map((previousTable.data ?? []).map((r) => [r.name, r])), series: previousSpark.data }
        : undefined,
    [comparison.seconds, previousTable.data, previousSpark.data]
  );
  const loading = table.loading || spark.loading || previousTable.loading || previousSpark.loading;
  useEffect(() => setLoading('dependencies', loading), [loading, setLoading]);
  useEffect(() => () => setLoading('dependencies', false), [setLoading]);

  const renderName = useMemo(
    () =>
      function Name(row: DependencyRow) {
        return (
          <span className={styles.nameCell}>
            <DependencyName name={row.name} type={row.type} subtype={row.subtype} to={dependencyLink(location.search, 'overview', row.name)} />
          </span>
        );
      },
    [location.search, styles]
  );
  const renderActions = useCallback((row: DependencyRow) => <RowActions target={{ kind: 'dependency', name: row.name }} />, []);

  if (table.error) {
    return (
      <Alert severity="error" title="Dependencies could not be loaded">
        {table.error}
      </Alert>
    );
  }
  if (!table.data) {
    return <LoadingPlaceholder text="Loading dependencies…" data-testid="apm-dependencies-loading" />;
  }
  if (rows.length === 0) {
    return (
      <div className={styles.empty} data-testid="apm-dependencies-empty">
        <strong>No dependencies found</strong>
        <div>Try another time range or reset the search filter.</div>
      </div>
    );
  }
  return (
    <div className={table.loading ? styles.stale : undefined} data-testid="apm-dependencies">
      <div className={styles.caption}>
        {rows.length} dependencies
        <Tooltip content={sourceNote}>
          <Icon name="info-circle" size="sm" aria-label={sourceNote} />
        </Tooltip>
        <span className={styles.comparison}>
          <ComparisonSelect />
        </span>
      </div>
      <DependencyTable previous={previous} rows={rows} nameHeader="Dependency" renderName={renderName} renderActions={renderActions} series={spark.data} bucketSeconds={bucket} />
    </div>
  );
}

export const getStyles = (theme: GrafanaTheme2) => ({
  caption: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    margin-bottom: ${theme.spacing(1)};
  `,
  comparison: css`
    margin-left: auto;
  `,
  nameCell: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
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

/**
 * Dependencies inventory (feature 11; APM-DEPMAP-01): every backend the services call (database,
 * cache, queue, external host) with latency, throughput, failed rate and impact, a sparkline each.
 * A name opens the dependency page; Discover is one click away on the exit spans.
 */
import React, { useEffect, useMemo } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Icon, IconButton, LoadingPlaceholder, Tooltip, useStyles2 } from '@grafana/ui';
import { locationService } from '@grafana/runtime';
import { useLocation } from 'react-router-dom';
import { useApm } from '../ApmContext';
import { DependencyName } from '../components/DependencyName';
import { DependencyTable } from '../components/DependencyTable';
import { dependencyInventoryQuery, dependencySeriesQuery, DependencyRow } from '../contracts/dependencies';
import { APPROXIMATE_NOTE, isProbeRange } from '../contracts/probe';
import { useContract } from '../contracts/useContract';
import { dependencyDiscoverUrl } from '../dependencyHandoff';
import { ApmScope } from '../handoff';
import { bucketSeconds, rangeSecondsOf, SPARKLINE_BUCKETS } from '../sql/buckets';
import { dependencyLink } from './dependencyLinks';

/** Sparklines are fetched for the highest-impact dependencies only. */
const SPARKLINE_DEPENDENCIES = 100;

export const DEPENDENCY_SOURCE_NOTE =
  'From raw spans: client and producer spans named by what they call. Spanmetrics have no destination, and the service graph cannot take filters or leave out browser spans.';

export function DependencyInventory() {
  const styles = useStyles2(getStyles);
  const location = useLocation();
  const { config, view, database, conditions, search, refreshNonce, setLoading } = useApm();
  const { timeRange } = search;
  const rangeSeconds = rangeSecondsOf(timeRange);
  const base = { database, tracesTable: config.logsTable, conditions };
  const scope: ApmScope = { view, search: search.search, filters: search.filters, timeRange };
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
  useEffect(() => setLoading('dependencies', table.loading || spark.loading), [table.loading, spark.loading, setLoading]);
  useEffect(() => () => setLoading('dependencies', false), [setLoading]);

  const renderName = useMemo(
    () =>
      function Name(row: DependencyRow) {
        return (
          <span className={styles.nameCell}>
            <DependencyName name={row.name} type={row.type} subtype={row.subtype} to={dependencyLink(location.search, 'overview', row.name)} />
            <IconButton
              name="compass"
              size="sm"
              tooltip="Open the exit spans in Discover"
              onClick={() => locationService.push(dependencyDiscoverUrl(scope, row.name))}
            />
          </span>
        );
      },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [location.search, styles, view, search.search, search.filters, timeRange]
  );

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
      </div>
      <DependencyTable rows={rows} nameHeader="Dependency" renderName={renderName} series={spark.data} bucketSeconds={bucket} />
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

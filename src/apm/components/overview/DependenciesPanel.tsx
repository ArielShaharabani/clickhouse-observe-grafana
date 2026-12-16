/**
 * Overview "Dependencies" panel (D4): what the service calls, top by impact, from the Dependencies
 * tab's contract (same SQL, so the same latency, throughput, failed rate and impact).
 */
import React, { useMemo } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { useStyles2 } from '@grafana/ui';
import { useLocation } from 'react-router-dom';
import { prefixRoute } from '../../../utils/utils.routing';
import { useApm } from '../../ApmContext';
import { APM_ROUTE } from '../../constants';
import { DependencyRow, serviceDependenciesQuery } from '../../contracts/dependencies';
import { useContract } from '../../contracts/useContract';
import { formatDuration, formatRate, formatThroughput } from '../../format';
import { dependencyLink, serviceLink } from '../../pages/dependencyLinks';
import { rangeSecondsOf } from '../../sql/buckets';
import { DependencyName } from '../DependencyName';
import { getPanelStyles, LOADING_TEXT, OverviewPanel } from './OverviewPanel';
import { topDependencies } from './overviewRows';

export function DependenciesPanel({ service }: { service: string }) {
  const styles = useStyles2(getPanelStyles);
  const own = useStyles2(getStyles);
  const location = useLocation();
  const { config, database, conditions, search, refreshNonce } = useApm();
  const { timeRange } = search;
  const table = useContract(
    serviceDependenciesQuery({
      database,
      tracesTable: config.logsTable,
      conditions,
      service,
      rangeSeconds: rangeSecondsOf(timeRange),
    }),
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  const rows = useMemo(() => (table.data ? topDependencies(table.data) : undefined), [table.data]);
  const empty = !rows
    ? table.loading
      ? LOADING_TEXT
      : undefined
    : rows.length === 0
      ? 'No dependencies found'
      : undefined;
  const toDependency = (r: DependencyRow) =>
    r.isService ? serviceLink(location.search, r.name) : dependencyLink(location.search, 'overview', r.name);

  return (
    <OverviewPanel
      data-testid="apm-overview-dependencies"
      title="Dependencies"
      viewAll={{
        label: 'View dependencies',
        to: {
          pathname: prefixRoute(`${APM_ROUTE}/services/${encodeURIComponent(service)}/dependencies`),
          search: location.search,
        },
      }}
      loading={table.loading}
      error={table.error}
      empty={empty}
    >
      <div className={styles.head}>
        <span className={styles.label}>Dependency</span>
        <span className={styles.figure}>Latency</span>
        <span className={styles.figure}>Throughput</span>
        <span className={styles.figure}>Failed</span>
      </div>
      {(rows ?? []).map((r) => (
        <div className={styles.row} key={r.name} data-testid="apm-overview-dependency-row">
          <div className={styles.label}>
            <DependencyName
              name={r.name}
              type={r.type}
              subtype={r.subtype}
              isService={r.isService}
              to={toDependency(r)}
            />
            <div className={own.impactTrack} aria-label={`Impact ${Math.round(r.impact)} of 100`}>
              <div className={own.impactBar} style={{ width: `${Math.max(1, r.impact)}%` }} />
            </div>
          </div>
          <span className={styles.figure}>{formatDuration(r.latencyMs)}</span>
          <span className={styles.figure}>{formatThroughput(r.throughput)}</span>
          <span className={styles.figure}>{formatRate(r.failureRate)}</span>
        </div>
      ))}
    </OverviewPanel>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  impactTrack: css`
    height: 4px;
    margin-top: ${theme.spacing(0.5)};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.secondary};
  `,
  impactBar: css`
    height: 100%;
    border-radius: ${theme.shape.radius.default};
    background: ${theme.visualization.getColorByName('blue')};
  `,
});

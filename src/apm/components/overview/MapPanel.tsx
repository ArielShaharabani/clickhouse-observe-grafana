/**
 * Overview "Service map" panel (D4): the service's one-hop neighbours (who calls it, what it calls)
 * from the service map's own contract. The full canvas (ServiceMapGraph) is a 520 px+ page-sized
 * component with find box, legend and minimap, so the overview lists the neighbours and links to
 * the map focused on the service.
 */
import React, { useMemo } from 'react';
import { useStyles2 } from '@grafana/ui';
import { Link, useLocation } from 'react-router-dom';
import { useApm } from '../../ApmContext';
import {
  DEFAULT_SAMPLE_PERCENT,
  sampleEveryOf,
  serviceLanguagesQuery,
  serviceMapNeighboursQuery,
  withoutRum,
} from '../../contracts/serviceMap';
import { useContract } from '../../contracts/useContract';
import { formatDuration, formatRate, formatThroughput } from '../../format';
import { rangeSecondsOf } from '../../sql/buckets';
import { buildServiceGraph } from '../../serviceMap/graph';
import { dependencyUrl, focusUrl, serviceUrl } from '../../serviceMap/urls';
import { getPanelStyles, LOADING_TEXT, OverviewPanel } from './OverviewPanel';
import { mapNeighbours, Neighbour } from './overviewRows';

/** The map page's default sample, so the numbers match the page this links to. */
const MAP_SAMPLE_EVERY = sampleEveryOf(DEFAULT_SAMPLE_PERCENT);
const HOPS = 1;
const SECONDS_PER_MINUTE = 60;

export function MapPanel({ service }: { service: string }) {
  const styles = useStyles2(getPanelStyles);
  const location = useLocation();
  const { config, database, conditions, search, refreshNonce } = useApm();
  const { timeRange } = search;
  const edges = useContract(
    serviceMapNeighboursQuery({
      service,
      database,
      tracesTable: config.logsTable,
      conditions,
      sampleEvery: MAP_SAMPLE_EVERY,
      rangeSeconds: rangeSecondsOf(timeRange),
    }),
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  // Browser (RUM) callers are left out, as on the map page: their SDK language comes from a small side query.
  const languages = useContract(
    serviceLanguagesQuery({ database, tracesTable: config.logsTable }),
    config.datasourceUid,
    timeRange,
    refreshNonce
  );
  const neighbours = useMemo(() => {
    if (!edges.data) {
      return undefined;
    }
    const callers = withoutRum(edges.data.edges, languages.data);
    const graph = buildServiceGraph(callers, { nodes: edges.data.nodes, focus: service, hops: HOPS });
    return mapNeighbours(graph, service);
  }, [edges.data, languages.data, service]);
  const minutes = rangeSecondsOf(timeRange) / SECONDS_PER_MINUTE;
  const none = neighbours && neighbours.upstream.length + neighbours.downstream.length === 0;
  const empty = !neighbours ? (edges.loading ? LOADING_TEXT : undefined) : none ? 'No connections found' : undefined;
  const to = (n: Neighbour) =>
    n.kind === 'group'
      ? undefined
      : n.kind === 'service'
        ? serviceUrl(n.name, location.search)
        : dependencyUrl(n.name, location.search);

  const section = (title: string, testId: string, list: Neighbour[]) =>
    list.length > 0 && (
      <div data-testid={testId}>
        <div className={styles.head}>
          <span className={styles.label}>{title}</span>
          <span className={styles.figure}>Latency</span>
          <span className={styles.figure}>Throughput</span>
          <span className={styles.figure}>Failed</span>
        </div>
        {list.map((n) => {
          const target = to(n);
          return (
            <div className={styles.row} key={`${title}/${n.id}`}>
              <div className={styles.label}>
                {target ? (
                  <Link className={styles.link} to={target} title={n.name}>
                    {n.name}
                  </Link>
                ) : (
                  <span className={styles.link}>{n.name}</span>
                )}
                <span className={styles.sub}>{n.kind}</span>
              </div>
              <span className={styles.figure}>{formatDuration(n.latencyMs)}</span>
              <span className={styles.figure}>{formatThroughput(minutes > 0 ? n.calls / minutes : null)}</span>
              <span className={styles.figure}>{formatRate(n.failureRate)}</span>
            </div>
          );
        })}
      </div>
    );

  return (
    <OverviewPanel
      data-testid="apm-overview-map"
      title="Service map"
      viewAll={{ label: 'Open service map', to: focusUrl(service, location.search) }}
      loading={edges.loading}
      error={edges.error}
      empty={empty}
    >
      {section('Called by', 'apm-overview-map-upstream', neighbours?.upstream ?? [])}
      {section('Calls', 'apm-overview-map-downstream', neighbours?.downstream ?? [])}
    </OverviewPanel>
  );
}

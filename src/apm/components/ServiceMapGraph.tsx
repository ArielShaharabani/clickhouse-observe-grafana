/**
 * The service map canvas (feature 10, DC-MAP-01/02): Grafana's own Node graph through PanelRenderer
 * on the edges of the service graph (or raw spans when filters need it). `focus` narrows it to one
 * service and its neighbours, which is the service-scoped map.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2, LoadingState } from '@grafana/data';
import { PanelRenderer } from '@grafana/runtime';
import { Alert, Icon, Tooltip, useStyles2 } from '@grafana/ui';
import { useApm } from '../ApmContext';
import { serviceMapEdgesQuery } from '../contracts/serviceMap';
import { useContract } from '../contracts/useContract';
import { rangeSecondsOf } from '../sql/buckets';
import { toNodeGraphFrames } from '../serviceMap/frames';
import { buildServiceGraph, ServiceGraph } from '../serviceMap/graph';
import { nodeUrls } from '../serviceMap/urls';

export const DEFAULT_HOPS = 1;
const NODE_GRAPH_PLUGIN = 'nodeGraph';
const LOADING_KEY = 'service-map';

export interface ServiceMapGraphProps {
  focus?: string;
  hops?: number;
  height?: number;
  /** Reports the whole graph (the page's focus select lists its services). */
  onGraph?: (graph: ServiceGraph) => void;
}

export function ServiceMapGraph({ focus, hops = DEFAULT_HOPS, height = 640, onGraph }: ServiceMapGraphProps) {
  const styles = useStyles2(getStyles);
  const { config, database, conditions, search, view, refreshNonce, setLoading } = useApm();
  const { timeRange } = search;
  const query = serviceMapEdgesQuery({ database, tracesTable: config.logsTable, conditions });
  const edges = useContract(query, config.datasourceUid, timeRange, refreshNonce);
  const full = useMemo(() => buildServiceGraph(edges.data ?? []), [edges.data]);
  const graph = useMemo(() => buildServiceGraph(edges.data ?? [], { focus, hops }), [edges.data, focus, hops]);
  const [setContainer, width] = useWidth();

  useEffect(() => setLoading(LOADING_KEY, edges.loading), [edges.loading, setLoading]);
  useEffect(() => () => setLoading(LOADING_KEY, false), [setLoading]);
  useEffect(() => onGraph?.(full), [full, onGraph]);

  const rangeSeconds = rangeSecondsOf(timeRange);
  const queryString = search.params.toString();
  const frames = useMemo(
    () =>
      toNodeGraphFrames(
        graph,
        rangeSeconds,
        nodeUrls(graph, { search: queryString, view, query: search.search, filters: search.filters, timeRange })
      ),
    [graph, rangeSeconds, queryString, search.search, search.filters, view, timeRange]
  );

  if (edges.error) {
    return (
      <Alert severity="error" title="Unable to load the service map">
        {edges.error}
      </Alert>
    );
  }
  if (edges.data && graph.nodes.length === 0) {
    return (
      <div className={styles.empty} data-testid="apm-map-empty">
        {focus && full.nodes.length > 0
          ? `No service named "${focus}" in this map.`
          : 'No services available. We can’t find any services to map within the selected time range, search and environment.'}
      </div>
    );
  }
  return (
    <div ref={setContainer} className={edges.loading ? styles.stale : undefined} data-testid="apm-map">
      <div className={styles.caption}>
        {graph.nodes.length} services and dependencies, {graph.edges.length} connections
        {edges.source && (
          <Tooltip content={sourceNote(edges.source)}>
            <Icon name="info-circle" size="sm" aria-label={sourceNote(edges.source)} />
          </Tooltip>
        )}
      </div>
      {width > 0 && graph.nodes.length > 0 && (
        <PanelRenderer
          title="Service map"
          pluginId={NODE_GRAPH_PLUGIN}
          width={width}
          height={height}
          data={{ state: LoadingState.Done, series: frames, timeRange }}
          options={{}}
        />
      )}
    </div>
  );
}

function sourceNote(source: string): string {
  return source === 'sg'
    ? 'From the collector’s service graph connector (about a minute behind). Browser and uninstrumented callers are not drawn.'
    : 'From raw spans: the search or filters use span fields the service graph does not have. Browser spans are excluded.';
}

/** The container's width, tracked with a ResizeObserver on the element a callback ref hands over. */
function useWidth(): [(el: HTMLDivElement | null) => void, number] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!el) {
      return undefined;
    }
    const obs = new ResizeObserver(() => setValue(el.clientWidth));
    obs.observe(el);
    return () => obs.disconnect();
  }, [el]);
  return [setEl, value];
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

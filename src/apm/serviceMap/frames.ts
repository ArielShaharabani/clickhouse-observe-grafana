/**
 * The map as Grafana Node graph data frames (nodes + edges; field names are the panel's contract:
 * https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/node-graph/).
 * Per-row URLs ride in plain fields; three field links read them, so the node's context menu offers
 * the same hand-offs for services and dependencies.
 */
import { createDataFrame, DataFrame, FieldType, Field } from '@grafana/data';
import { formatDuration, formatRate, formatThroughput } from '../format';
import { GraphNode, GraphEdge, NodeKind, ServiceGraph } from './graph';

export interface NodeUrls {
  /** Service overview, or dependency detail for a dependency. */
  details: string;
  discover: string;
  focus: string;
}

export const NODE_ICON: Record<NodeKind, string> = {
  service: 'apps',
  db: 'database',
  messaging: 'envelope',
  external: 'cloud',
};
export const NODE_KIND_LABEL: Record<NodeKind, string> = {
  service: 'Service',
  db: 'Database',
  messaging: 'Messaging',
  external: 'External',
};

const NODES_FRAME = 'nodes';
const EDGES_FRAME = 'edges';
const COLOR_OK = 'green';
const COLOR_FAILED = 'red';

export function toNodeGraphFrames(
  graph: ServiceGraph,
  rangeSeconds: number,
  urls: (node: GraphNode) => NodeUrls
): DataFrame[] {
  const minutes = Math.max(rangeSeconds / 60, 1 / 60);
  const nodeUrls = graph.nodes.map(urls);
  const linkField = (name: string, key: keyof NodeUrls, title: string): Field =>
    ({
      name,
      type: FieldType.string,
      values: nodeUrls.map((u) => u[key]),
      config: { links: [{ title, url: `\${__data.fields.${name}}`, targetBlank: false }] },
    }) as Field;
  const nodes = createDataFrame({
    name: NODES_FRAME,
    meta: { preferredVisualisationType: 'nodeGraph' },
    fields: [
      { name: 'id', type: FieldType.string, values: graph.nodes.map((n) => n.id) },
      { name: 'title', type: FieldType.string, values: graph.nodes.map((n) => n.name) },
      { name: 'subTitle', type: FieldType.string, values: graph.nodes.map((n) => NODE_KIND_LABEL[n.kind]) },
      { name: 'mainStat', type: FieldType.string, values: graph.nodes.map((n) => formatDuration(n.latencyMs)) },
      { name: 'secondaryStat', type: FieldType.string, values: graph.nodes.map((n) => formatThroughput(n.calls / minutes)) },
      { name: 'icon', type: FieldType.string, values: graph.nodes.map((n) => NODE_ICON[n.kind]) },
      {
        name: 'arc__ok',
        type: FieldType.number,
        values: graph.nodes.map((n) => (n.calls > 0 ? 1 - n.failed / n.calls : 1)),
        config: { color: { mode: 'fixed', fixedColor: COLOR_OK } },
      },
      {
        name: 'arc__failed',
        type: FieldType.number,
        values: graph.nodes.map((n) => (n.calls > 0 ? n.failed / n.calls : 0)),
        config: { color: { mode: 'fixed', fixedColor: COLOR_FAILED } },
      },
      { name: 'detail__Type', type: FieldType.string, values: graph.nodes.map((n) => NODE_KIND_LABEL[n.kind]) },
      { name: 'detail__Calls received', type: FieldType.number, values: graph.nodes.map((n) => n.calls) },
      { name: 'detail__Failed rate', type: FieldType.string, values: graph.nodes.map((n) => formatRate(n.calls > 0 ? n.failed / n.calls : null)) },
      linkField('details_url', 'details', 'Details'),
      linkField('discover_url', 'discover', 'Explore spans in Discover'),
      linkField('focus_url', 'focus', 'Focus map on this node'),
    ],
  });
  const edges = createDataFrame({
    name: EDGES_FRAME,
    meta: { preferredVisualisationType: 'nodeGraph' },
    fields: [
      { name: 'id', type: FieldType.string, values: graph.edges.map((e: GraphEdge) => e.id) },
      { name: 'source', type: FieldType.string, values: graph.edges.map((e) => e.source) },
      { name: 'target', type: FieldType.string, values: graph.edges.map((e) => e.target) },
      { name: 'mainStat', type: FieldType.string, values: graph.edges.map((e) => formatThroughput(e.calls / minutes)) },
      { name: 'secondaryStat', type: FieldType.string, values: graph.edges.map((e) => formatDuration(e.latencyMs)) },
      { name: 'detail__Calls', type: FieldType.number, values: graph.edges.map((e) => e.calls) },
      { name: 'detail__Failed', type: FieldType.number, values: graph.edges.map((e) => e.failed) },
      { name: 'detail__Failed rate', type: FieldType.string, values: graph.edges.map((e) => formatRate(e.calls > 0 ? e.failed / e.calls : null)) },
      { name: 'color', type: FieldType.string, values: graph.edges.map((e) => (e.calls > 0 && e.failed / e.calls >= 0.1 ? COLOR_FAILED : '')) },
    ],
  });
  return [nodes, edges];
}

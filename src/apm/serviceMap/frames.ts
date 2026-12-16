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

export function toNodeGraphFrames(graph: ServiceGraph, rangeSeconds: number, urls: (node: GraphNode) => NodeUrls): DataFrame[] {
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
      {
        name: 'title',
        type: FieldType.string,
        values: graph.nodes.map((n) => n.name),
        config: { displayName: 'Name' },
      },
      {
        name: 'subTitle',
        type: FieldType.string,
        values: graph.nodes.map((n) => NODE_KIND_LABEL[n.kind]),
        config: { displayName: 'Type' },
      },
      {
        name: 'mainStat',
        type: FieldType.string,
        values: graph.nodes.map((n) => formatDuration(n.latencyMs)),
        config: { displayName: 'Latency (avg.)' },
      },
      {
        name: 'secondaryStat',
        type: FieldType.string,
        values: graph.nodes.map((n) => formatThroughput(n.calls / minutes)),
        config: { displayName: 'Throughput' },
      },
      {
        name: 'arc__ok',
        type: FieldType.number,
        values: graph.nodes.map((n) => (n.calls > 0 ? 1 - n.failed / n.calls : 1)),
        config: { displayName: 'Succeeded', color: { mode: 'fixed', fixedColor: COLOR_OK } },
      },
      {
        name: 'arc__failed',
        type: FieldType.number,
        values: graph.nodes.map((n) => (n.calls > 0 ? n.failed / n.calls : 0)),
        config: { displayName: 'Failed', color: { mode: 'fixed', fixedColor: COLOR_FAILED } },
      },
      {
        name: 'detail__Calls received',
        type: FieldType.string,
        values: graph.nodes.map((n) => formatCount(n.calls)),
        config: { displayName: 'Calls received' },
      },
      {
        name: 'detail__Failed rate',
        type: FieldType.string,
        values: graph.nodes.map((n) => formatRate(n.calls > 0 ? n.failed / n.calls : null)),
        config: { displayName: 'Failed rate' },
      },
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
      {
        name: 'mainStat',
        type: FieldType.string,
        values: graph.edges.map((e) => formatThroughput(e.calls / minutes)),
        config: { displayName: 'Throughput' },
      },
      {
        name: 'secondaryStat',
        type: FieldType.string,
        values: graph.edges.map((e) => formatDuration(e.latencyMs)),
        config: { displayName: 'Latency (avg.)' },
      },
      {
        name: 'detail__Calls',
        type: FieldType.string,
        values: graph.edges.map((e) => formatCount(e.calls)),
        config: { displayName: 'Calls' },
      },
      {
        name: 'detail__Failed',
        type: FieldType.string,
        values: graph.edges.map((e) => formatCount(e.failed)),
        config: { displayName: 'Failed' },
      },
      {
        name: 'detail__Failed rate',
        type: FieldType.string,
        values: graph.edges.map((e) => formatRate(e.calls > 0 ? e.failed / e.calls : null)),
        config: { displayName: 'Failed rate' },
      },
      {
        name: 'color',
        type: FieldType.string,
        values: graph.edges.map((e) => (e.calls > 0 && e.failed / e.calls >= 0.1 ? COLOR_FAILED : '')),
      },
    ],
  });
  return [nodes, edges];
}

/** The popover shows a number field with two decimals and its unit text, so counts go in as text. */
function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

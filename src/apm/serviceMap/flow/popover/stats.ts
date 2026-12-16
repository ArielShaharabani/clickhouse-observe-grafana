/** Pure helpers of the node and edge popovers: the three stats Kibana shows, labels and a11y text. */
import { formatDuration, formatRate, formatThroughput } from '../../../format';
import { GraphNode, NodeKind } from '../../graph';
import { MapScale } from '../model';

export const POPOVER_LABEL = {
  latency: 'Latency (avg.)',
  throughput: 'Throughput (avg.)',
  failed: 'Failed rate (avg.)',
  members: 'External resources',
  detailsService: 'Service details',
  detailsDependency: 'Dependency details',
  focus: 'Focus map',
  discover: 'Open in Discover',
  close: 'Close',
} as const;

export const NODE_KIND_LABEL: Record<NodeKind, string> = {
  service: 'Service',
  db: 'Database',
  messaging: 'Messaging',
  external: 'External',
  group: 'Grouped resources',
};

export const NOTE_DEPENDENCY = 'Stats are the calls received from instrumented services; the dependency itself is not instrumented.';
export const NOTE_TWO_WAY = 'Two-way connection: calls in both directions are combined.';

export interface StatLine {
  label: string;
  value: string;
}

/** The three stats of a node or an edge. */
export function callStats(calls: number, failed: number, latencyMs: number | null, scale: Pick<MapScale, 'rangeSeconds'>): StatLine[] {
  const minutes = Math.max(scale.rangeSeconds / 60, 1 / 60);
  return [
    { label: POPOVER_LABEL.latency, value: formatDuration(latencyMs) },
    { label: POPOVER_LABEL.throughput, value: formatThroughput(calls / minutes) },
    { label: POPOVER_LABEL.failed, value: formatRate(calls > 0 ? failed / calls : null) },
  ];
}

/** "Database · postgresql", "Service · go". */
export function nodeSubtitle(node: GraphNode): string {
  const detail = node.kind === 'service' ? node.language : node.subtype;
  return [NODE_KIND_LABEL[node.kind], detail].filter(Boolean).join(' · ');
}

export function nodeNotes(node: GraphNode): string[] {
  return node.kind === 'service' ? [] : [NOTE_DEPENDENCY];
}

export function nodeAriaLabel(name: string): string {
  return `Details for ${name}. Press Escape to close.`;
}

export function edgeAriaLabel(source: string, target: string): string {
  return `Details for connection from ${source} to ${target}. Press Escape to close.`;
}

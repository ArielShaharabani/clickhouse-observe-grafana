/** dagre layout of the service map: ranks follow the call direction, node boxes follow the drawn sizes. */
import dagre from '@dagrejs/dagre';
import { MapDirection, MapFlowEdge, MapFlowNode } from './model';

export const NODE_SEP = 80;
export const RANK_SEP = 120;
/** Service circle diameter range (px), by sqrt(calls / max calls). */
export const MIN_NODE_SIZE = 32;
export const MAX_NODE_SIZE = 60;
/** The name label sits under the node: the layout box leaves room for it. */
export const LABEL_WIDTH = 120;
export const LABEL_HEIGHT = 28;

export function layoutMap(nodes: MapFlowNode[], edges: MapFlowEdge[], direction: MapDirection): MapFlowNode[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: direction, nodesep: NODE_SEP, ranksep: RANK_SEP });
  g.setDefaultEdgeLabel(() => ({}));
  const boxes = new Map(nodes.map((n) => [n.id, boxOf(n)]));
  for (const n of nodes) {
    g.setNode(n.id, boxes.get(n.id)!);
  }
  for (const e of edges) {
    if (boxes.has(e.source) && boxes.has(e.target)) {
      g.setEdge(e.source, e.target);
    }
  }
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    const box = boxes.get(n.id)!;
    // dagre positions centres; React Flow positions the top-left corner.
    return { ...n, position: { x: p.x - box.width / 2, y: p.y - box.height / 2 } };
  });
}

/** Diameter of a node by its share of the map's busiest node. */
export function nodeSize(calls: number, maxCalls: number): number {
  const share = maxCalls > 0 ? Math.sqrt(Math.max(calls, 0) / maxCalls) : 0;
  return Math.round(MIN_NODE_SIZE + (MAX_NODE_SIZE - MIN_NODE_SIZE) * Math.min(share, 1));
}

function boxOf(n: MapFlowNode): { width: number; height: number } {
  const size = nodeSize(n.data.node.calls, n.data.scale.maxNodeCalls);
  return { width: Math.max(size, LABEL_WIDTH), height: size + LABEL_HEIGHT };
}

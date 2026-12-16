/** STUB (scaffold): map-canvas agent replaces this with the dagre layout. */
import { MapDirection, MapFlowEdge, MapFlowNode } from './model';

export function layoutMap(nodes: MapFlowNode[], edges: MapFlowEdge[], direction: MapDirection): MapFlowNode[] {
  void edges;
  void direction;
  return nodes.map((n, i) => ({ ...n, position: { x: i * 150, y: 100 } }));
}

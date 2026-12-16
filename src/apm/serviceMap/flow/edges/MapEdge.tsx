/** STUB (scaffold): map-visuals agent replaces this. */
import React from 'react';
import { BaseEdge, EdgeProps, getBezierPath } from '@xyflow/react';
import { MapFlowEdge } from '../model';

export function MapEdge(p: EdgeProps<MapFlowEdge>) {
  const [path] = getBezierPath(p);
  return <BaseEdge id={p.id} path={path} markerEnd={p.markerEnd} />;
}

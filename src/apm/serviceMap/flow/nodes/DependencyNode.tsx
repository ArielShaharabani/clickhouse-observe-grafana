/** STUB (scaffold): map-visuals agent replaces this. */
import React from 'react';
import { Handle, NodeProps, Position } from '@xyflow/react';
import { MapFlowNode } from '../model';

export function DependencyNode({ data }: NodeProps<MapFlowNode>) {
  return (
    <div>
      <Handle type="target" position={Position.Left} />
      {data.node.name}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

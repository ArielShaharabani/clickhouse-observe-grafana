/** Service: a circle sized by calls, health ring by failure rate, language badge inside, name under it. */
import React from 'react';
import { Handle, NodeProps, Position } from '@xyflow/react';
import { cx } from '@emotion/css';
import { useStyles2, useTheme2 } from '@grafana/ui';
import { MapFlowNode } from '../model';
import { handleSides, healthColor, healthOf, nodeSize, serviceBadge } from '../style';
import { getNodeStyles } from './nodeStyles';

const RING_WIDTH = 4;
const BADGE_FONT_RATIO = 0.36;

export function ServiceNode({ data, selected }: NodeProps<MapFlowNode>) {
  const styles = useStyles2(getNodeStyles);
  const theme = useTheme2();
  const { node, scale, direction } = data;
  const size = nodeSize(node, scale.maxNodeCalls);
  const ring = healthColor(theme, healthOf(node.calls, node.failed));
  const sides = handleSides(direction);
  const outline = selected ? styles.selected : data.matched ? styles.matched : data.focused ? styles.focused : data.alerts ? styles.alerting : '';
  return (
    <div className={styles.wrap} data-testid="apm-map-node" data-kind="service" aria-label={`Service ${node.name}`}>
      <Handle
        type="target"
        position={sides.target === 'top' ? Position.Top : Position.Left}
        className={styles.handle}
      />
      <div
        className={cx(styles.shape, styles.round, outline)}
        style={{
          width: size,
          height: size,
          border: `${RING_WIDTH}px solid ${ring}`,
          fontSize: size * BADGE_FONT_RATIO,
        }}
      >
        {serviceBadge(node)}
        {!!data.alerts && (
          <span className={styles.alertBadge} data-testid="apm-map-node-alerts" title={`${data.alerts} active alerts`}>
            {data.alerts}
          </span>
        )}
      </div>
      <div className={styles.label} title={node.name}>
        {node.name}
      </div>
      <Handle
        type="source"
        position={sides.source === 'bottom' ? Position.Bottom : Position.Right}
        className={styles.handle}
      />
    </div>
  );
}

/** STUB (scaffold): map-popover agent replaces this. */
import React from 'react';
import { NodePopoverProps } from '../model';

export function NodePopover({ node }: NodePopoverProps) {
  return <div data-testid="apm-map-node-popover">{node.name}</div>;
}

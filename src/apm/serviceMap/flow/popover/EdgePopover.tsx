/** STUB (scaffold): map-popover agent replaces this. */
import React from 'react';
import { EdgePopoverProps } from '../model';

export function EdgePopover({ source, target }: EdgePopoverProps) {
  return <div data-testid="apm-map-edge-popover">{`${source.name} to ${target.name}`}</div>;
}

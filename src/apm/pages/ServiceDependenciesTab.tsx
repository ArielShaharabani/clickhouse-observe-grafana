/**
 * Service Dependencies tab (feature 11/13; behaviour-dependencies-map.md).
 * SCAFFOLD (owner: apm-deps). Replace the body; keep the export name and props.
 */
import React from 'react';
import { PendingPage } from './PendingPage';

export function ServiceDependenciesTab(_props: { service: string }) {
  return <PendingPage feature="Service dependencies" />;
}

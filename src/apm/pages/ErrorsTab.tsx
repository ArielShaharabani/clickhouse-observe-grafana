/**
 * Service Errors tab (feature 9; behaviour-waterfall-errors.md Errors tab).
 * SCAFFOLD (owner: apm-errors). Replace the body; keep the export name and props.
 */
import React from 'react';
import { PendingPage } from './PendingPage';

export function ErrorsTab(_props: { service: string }) {
  return <PendingPage feature="Errors" />;
}

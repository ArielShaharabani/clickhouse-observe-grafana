/**
 * Full trace page /apm/traces/:traceId (feature 4): the whole trace as a TraceWaterfall; target of trace links from Discover and errors.
 * SCAFFOLD (owner: apm-waterfall). Replace the body; keep the export name and props.
 */
import React from 'react';
import { PendingPage } from './PendingPage';

export function TracePage() {
  return <PendingPage feature="Trace" />;
}

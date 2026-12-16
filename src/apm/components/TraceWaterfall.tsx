/**
 * One trace as a waterfall (feature 4; behaviour-waterfall-errors.md APM-WATERFALL-01..05,
 * contracts/waterfall-errors.md). Owned by the `apm-waterfall` work; other pages only use the props.
 *
 * SCAFFOLD: the props are the contract between the waterfall and its hosts (transaction detail,
 * trace page, errors). Keep them stable; add optional props only.
 */
import React from 'react';
import { TimeRange } from '@grafana/data';
import { PendingPage } from '../pages/PendingPage';

export interface TraceWaterfallProps {
  traceId: string;
  /** Range the trace is looked up in (widened by the waterfall itself as the contract says). */
  timeRange: TimeRange;
  /** The span the host is about (the sample's transaction): highlighted and scrolled into view. */
  focusSpanId?: string;
  /** Selected row (flyout open); controlled by the host so it can live in the URL (APM_URL.spanId). */
  selectedSpanId?: string;
  onSelectSpan?: (spanId: string | undefined) => void;
  /** Height cap in px; undefined = grow with the rows (Kibana does not cap). */
  maxHeight?: number;
}

export function TraceWaterfall(_props: TraceWaterfallProps) {
  return <PendingPage feature="Trace waterfall" />;
}

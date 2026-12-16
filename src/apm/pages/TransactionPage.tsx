/**
 * Transaction detail (feature 8; behaviour-transactions-traces.md + APM-WATERFALL-01): charts for one transaction group, latency distribution, trace sample pager with the TraceWaterfall.
 * SCAFFOLD (owner: apm-txn). Replace the body; keep the export name and props.
 */
import React from 'react';
import { PendingPage } from './PendingPage';

export function TransactionPage(_props: { service: string; transactionType: string }) {
  return <PendingPage feature="Transaction detail" />;
}

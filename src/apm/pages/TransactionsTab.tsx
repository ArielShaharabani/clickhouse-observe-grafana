/**
 * Service Transactions tab (feature 3 full list; behaviour-transactions-traces.md).
 * SCAFFOLD (owner: apm-txn). Replace the body; keep the export name and props.
 */
import React from 'react';
import { PendingPage } from './PendingPage';

export function TransactionsTab(_props: { service: string; transactionType: string }) {
  return <PendingPage feature="Transactions" />;
}

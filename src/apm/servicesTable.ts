/**
 * Pure state of the Services inventory table (APM-GLOBAL-07/08): which column sorts and in which
 * direction (URL `sortField` / `sortDirection`, same keys as the traces list). Page and page size
 * reuse the traces list helpers (`parsePage`, `parsePageSize`). URL values are untrusted: anything
 * unknown falls back to the default.
 */
import { ServiceRow } from './contracts/inventory';
import { SortDirection } from './tracesTable';

export type ServiceSortField = 'serviceName' | 'transactionType' | 'latency' | 'throughput' | 'failureRate';

export interface ServiceSort {
  field: ServiceSortField;
  direction: SortDirection;
}

export const DEFAULT_SERVICE_SORT: ServiceSort = { field: 'throughput', direction: 'desc' };

/** Sortable table column id -> URL sortField. */
export const SERVICE_SORT_FIELD_OF_COLUMN: Record<string, ServiceSortField> = {
  service: 'serviceName',
  transactionType: 'transactionType',
  latencyMs: 'latency',
  throughput: 'throughput',
  failureRate: 'failureRate',
};

const PICK: Record<ServiceSortField, (r: ServiceRow) => string | number> = {
  serviceName: (r) => r.service.toLowerCase(),
  transactionType: (r) => r.transactionType.toLowerCase(),
  latency: (r) => r.latencyMs ?? -Infinity,
  throughput: (r) => r.throughput,
  failureRate: (r) => r.failureRate ?? -Infinity,
};

export function parseServiceSort(field: string | undefined, direction: string | undefined): ServiceSort {
  if (!field || !Object.prototype.hasOwnProperty.call(PICK, field)) {
    return DEFAULT_SERVICE_SORT;
  }
  return { field: field as ServiceSortField, direction: direction === 'asc' ? 'asc' : 'desc' };
}

/** Nulls last whatever the direction; ties keep the inventory's order. */
export function sortServices(rows: ServiceRow[], sort: ServiceSort): ServiceRow[] {
  const pick = PICK[sort.field];
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = pick(a);
    const y = pick(b);
    return x === y ? 0 : x > y ? sign : -sign;
  });
}

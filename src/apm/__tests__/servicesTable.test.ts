import { ServiceRow } from '../contracts/inventory';
import { DEFAULT_SERVICE_SORT, parseServiceSort, sortServices } from '../servicesTable';

const row = (service: string, throughput: number, latencyMs: number | null): ServiceRow =>
  ({
    service,
    throughput,
    latencyMs,
    failureRate: null,
    transactionType: 'request',
    environments: [],
    language: '',
  }) as unknown as ServiceRow;

describe('services table state (APM-GLOBAL-07/08)', () => {
  it('defaults to throughput descending and ignores unknown URL values', () => {
    expect(parseServiceSort(undefined, undefined)).toEqual(DEFAULT_SERVICE_SORT);
    expect(parseServiceSort('constructor', 'asc')).toEqual(DEFAULT_SERVICE_SORT);
    expect(parseServiceSort('latency', 'asc')).toEqual({ field: 'latency', direction: 'asc' });
    expect(parseServiceSort('latency', 'sideways')).toEqual({ field: 'latency', direction: 'desc' });
  });

  it('sorts by the field, nulls at the low end', () => {
    const rows = [row('b', 5, 20), row('a', 9, null), row('c', 1, 5)];
    expect(sortServices(rows, DEFAULT_SERVICE_SORT).map((r) => r.service)).toEqual(['a', 'b', 'c']);
    expect(sortServices(rows, { field: 'serviceName', direction: 'asc' }).map((r) => r.service)).toEqual(['a', 'b', 'c']);
    expect(sortServices(rows, { field: 'latency', direction: 'desc' }).map((r) => r.service)).toEqual(['b', 'c', 'a']);
  });
});

import { MAX_TRACE_GROUPS, toTraceGroups, tracesListQuery } from '../contracts/traces';

const input = { database: 'otel', tracesTable: 'otel_traces', conditions: ["ServiceName = 'cart'"], rangeSeconds: 600 };

describe('traces list (DC-INV-03)', () => {
  it('reads root spans only, from raw spans, with the search conditions', () => {
    const q = tracesListQuery(input);
    expect(q.source).toBe('raw');
    expect(q.sql).toContain("ParentSpanId = ''");
    expect(q.sql).toContain("ServiceName = 'cart'");
    expect(q.sql).toContain('GROUP BY ServiceName, SpanName');
    // Attribute maps are read on each group's latest root rows only (two-phase, ordering-key lookup).
    expect(q.sql).toContain('(ServiceName, SpanName, toDateTime(Timestamp)) IN (SELECT ServiceName, SpanName, toDateTime(lastTs) FROM groups)');
    expect(q.sql).toContain("ResourceAttributes['process.runtime.name']");
    expect(q.sql).toContain(`LIMIT ${MAX_TRACE_GROUPS}`);
  });

  it('min-max normalises impact and computes traces per minute', () => {
    const groups = toTraceGroups(
      [
        { service: 'frontend', name: 'GET /', ttype: 'request', language: 'nodejs', runtime: 'nodejs', traces: 50, failures: 5, sumMs: 1000 },
        { service: 'loadgen', name: 'user_browse', ttype: 'unknown', language: 'python', traces: 10, failures: 0, sumMs: 550 },
        { service: 'cart', name: 'GetCart', ttype: '', language: '', traces: 20, failures: 0, sumMs: 100 },
      ],
      600
    );
    expect(groups.map((g) => g.impact)).toEqual([100, 50, 0]);
    expect(groups[0]).toMatchObject({ avgMs: 20, tpm: 5, failureRate: 0.1, transactionType: 'request' });
    expect(groups[2].transactionType).toBe('unknown');
  });

  it('gives a single group impact 0, like Kibana', () => {
    const [g] = toTraceGroups([{ service: 's', name: 'n', ttype: 'request', language: '', traces: 1, failures: 0, sumMs: 9 }], 60);
    expect(g.impact).toBe(0);
  });

  it('maps no rows to an empty list', () => {
    expect(toTraceGroups([], 60)).toEqual([]);
  });
});

import { rawEdgeStats, serviceMapEdgesQuery, sgEdgeStats } from '../contracts/serviceMap';
import { buildServiceGraph, focusGraph } from '../serviceMap/graph';
import { toNodeGraphFrames } from '../serviceMap/frames';

const input = { database: 'otel', tracesTable: 'otel_traces', conditions: [] as string[] };

describe('service map source (DC-MAP-01)', () => {
  it('uses the service graph without conditions and raw spans with any', () => {
    const sg = serviceMapEdgesQuery(input);
    expect(sg.source).toBe('sg');
    expect(sg.sql).toContain('traces_service_graph_request_total');
    expect(sg.sql).toContain('traces_service_graph_request_client');
    const raw = serviceMapEdgesQuery({ ...input, conditions: ["ServiceName = 'frontend'"] });
    expect(raw.source).toBe('raw');
    expect(raw.sql).toContain("ServiceName = 'frontend'");
    expect(raw.sql).toContain("'webjs'");
    expect(raw.sql).toContain('LEFT JOIN children');
  });
});

describe('service graph rows', () => {
  const row = (kind: string, client: string, server: string, virtualNode: string, calls: number, failed = 0, sumSeconds = 0) => ({
    kind, client, server, virtualNode, dbSystem: '', messaging: '', calls, failed, sumSeconds,
  });

  it('drops user callers, joins latency and folds virtual rows into the real edge', () => {
    const stats = sgEdgeStats([
      row('calls', 'user', 'frontend', 'client', 50),
      row('calls', 'cart', 'flagd', '', 10),
      row('calls', 'cart', 'flagd', 'server', 5, 1),
      row('latency', 'cart', 'flagd', '', 10, 0, 0.1),
      row('latency', 'cart', 'flagd', 'server', 5, 0, 0.05),
      row('calls', 'cart', 'valkey', 'server', 4),
      row('calls', 'a', 'b', '', 0),
    ]);
    expect(stats).toHaveLength(2);
    const flagd = stats.find((s) => s.target === 'flagd')!;
    expect(flagd).toMatchObject({ calls: 15, failed: 1, dependency: false });
    expect(flagd.latencyMs).toBeCloseTo(10);
    expect(stats.find((s) => s.target === 'valkey')).toMatchObject({ dependency: true, latencyMs: null });
  });

  it('reads raw rows', () => {
    const [e] = rawEdgeStats([{ source: 'a', target: 'db', dependency: 1, depType: 'db', calls: 4, failed: 1, sumMs: 40 }]);
    expect(e).toMatchObject({ dependency: true, depType: 'db', latencyMs: 10 });
  });
});

describe('graph building (DC-MAP-02)', () => {
  const stats = [
    { source: 'web', target: 'api', dependency: false, depType: 'external' as const, calls: 10, failed: 1, latencyMs: 20 },
    { source: 'api', target: 'pg', dependency: true, depType: 'db' as const, calls: 30, failed: 0, latencyMs: 2 },
    { source: 'api', target: 'cache', dependency: true, depType: 'external' as const, calls: 5, failed: 0, latencyMs: null },
    { source: 'api', target: 'worker', dependency: false, depType: 'external' as const, calls: 5, failed: 0, latencyMs: 1 },
    { source: 'worker', target: 'mail', dependency: true, depType: 'external' as const, calls: 1, failed: 0, latencyMs: 1 },
  ];

  it('classifies services and dependencies and aggregates what a node received', () => {
    const g = buildServiceGraph(stats);
    expect(g.nodes.find((n) => n.id === 'api')).toMatchObject({ kind: 'service', calls: 10, failed: 1, latencyMs: 20 });
    expect(g.nodes.find((n) => n.id === '>pg')).toMatchObject({ kind: 'db', name: 'pg' });
    expect(g.edges.find((e) => e.id === 'api~>pg')?.calls).toBe(30);
  });

  it('focuses by hops in either direction', () => {
    const g = buildServiceGraph(stats);
    expect(focusGraph(g, 'api', 0).nodes.map((n) => n.id)).toEqual(['api']);
    expect(focusGraph(g, 'api', 1).nodes.map((n) => n.id).sort()).toEqual(['>cache', '>pg', 'api', 'web', 'worker']);
    expect(focusGraph(g, 'api', 2).nodes).toHaveLength(6);
    expect(focusGraph(g, 'nope', 1).nodes).toEqual([]);
    expect(buildServiceGraph(stats, { focus: 'worker', hops: 1 }).edges).toHaveLength(2);
  });

  it('builds node graph frames with link urls', () => {
    const g = buildServiceGraph(stats);
    const [nodes, edges] = toNodeGraphFrames(g, 600, (n) => ({ details: `/d/${n.name}`, discover: '/x', focus: '/f' }));
    expect(nodes.name).toBe('nodes');
    expect(edges.fields.find((f) => f.name === 'source')?.values).toHaveLength(g.edges.length);
    const url = nodes.fields.find((f) => f.name === 'details_url')!;
    expect(url.values[0]).toBe('/d/web');
    expect(url.config.links?.[0].url).toBe('${__data.fields.details_url}');
    // The popover lists fields by display name; counts go in as text (a number field shows two decimals and its unit).
    expect(nodes.fields.find((f) => f.name === 'title')?.config.displayName).toBe('Name');
    expect(nodes.fields.find((f) => f.name === 'subTitle')?.config.displayName).toBe('Type');
    expect(nodes.fields.find((f) => f.name === 'detail__Calls received')?.values[0]).toMatch(/^[\d,]+$/);
  });
});

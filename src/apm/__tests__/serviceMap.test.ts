import {
  consumerStats, hostOfUrl, languageMap, messagingConsumersQuery, rawEdgeStats, serviceLanguagesQuery, serviceMapEdgesQuery, sgEdgeStats,
} from '../contracts/serviceMap';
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

describe('map v2 data: subtype, language, two-way, groups, consumers', () => {
  const stat = (source: string, target: string, over: Record<string, unknown> = {}) => ({
    source, target, dependency: false, depType: 'external' as const, calls: 10, failed: 0, latencyMs: 10, ...over,
  });
  const dep = (source: string, target: string, over: Record<string, unknown> = {}) => stat(source, target, { dependency: true, ...over });

  it('types sg dependencies: attributes, then name hints (valkey is a db), URL targets are http hosts', () => {
    const row = (server: string, dbSystem = '', messaging = '') => ({
      kind: 'calls', client: 'cart', server, virtualNode: 'server', dbSystem, messaging, calls: 3, failed: 0, sumSeconds: 0,
    });
    const stats = sgEdgeStats([
      row('valkey-cart'), row('astronomy-db', 'postgresql'), row('kafka', '', 'kafka'),
      row('http://frontend-proxy:8080/api/cart'), row('quote'),
    ]);
    const by = (t: string) => stats.find((s) => s.target === t)!;
    expect(by('valkey-cart')).toMatchObject({ depType: 'db', subtype: 'valkey' });
    expect(by('astronomy-db')).toMatchObject({ depType: 'db', subtype: 'postgresql' });
    expect(by('kafka')).toMatchObject({ depType: 'messaging', subtype: 'kafka' });
    expect(by('frontend-proxy:8080')).toMatchObject({ depType: 'external', subtype: 'http' });
    expect(by('quote')).toMatchObject({ depType: 'external', subtype: 'http' });
    expect(hostOfUrl('plain')).toBe('plain');
  });

  it('carries the subtype to the node and the language to services', () => {
    const g = buildServiceGraph([stat('web', 'api'), dep('api', 'redis', { depType: 'db', subtype: 'redis' })], { languages: { web: 'nodejs', redis: 'x' } });
    expect(g.nodes.find((n) => n.id === '>redis')).toMatchObject({ kind: 'db', subtype: 'redis' });
    expect(g.nodes.find((n) => n.id === 'web')?.language).toBe('nodejs');
    expect(g.nodes.find((n) => n.id === '>redis')?.language).toBeUndefined();
  });

  it('reads raw subtype and builds the language and consumer queries', () => {
    expect(rawEdgeStats([{ source: 'a', target: 'db', dependency: 1, depType: 'db', subtype: 'postgresql', calls: 1, failed: 0, sumMs: 1 }])[0].subtype).toBe('postgresql');
    expect(serviceMapEdgesQuery({ ...input, conditions: ['x'] }).sql).toContain('AS subtype');
    expect(serviceLanguagesQuery(input).sql).toContain("ResourceAttributes['telemetry.sdk.language']");
    expect(languageMap([{ service: 'a', language: 'go' }, { service: 'b', language: '' }])).toEqual({ a: 'go' });
    const q = messagingConsumersQuery({ ...input, conditions: ["ServiceName = 'a'"] });
    expect(q.sql).toContain("SpanKind = 'Consumer'");
    expect(q.sql).toContain("ServiceName = 'a'");
    expect(consumerStats([{ service: 'a', system: 'kafka', topic: 't', calls: 4, failed: 1, sumMs: 8 }, { service: 'b', system: '', calls: 1 }])).toEqual([
      { service: 'a', system: 'kafka', topic: 't', calls: 4, failed: 1, latencyMs: 2 },
    ]);
  });

  it('merges A->B and B->A into one two-way edge keeping each direction', () => {
    const g = buildServiceGraph([stat('a', 'b', { calls: 10, latencyMs: 10 }), stat('b', 'a', { calls: 30, failed: 3, latencyMs: 20 })]);
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0]).toMatchObject({
      id: 'a~b', bidirectional: true, calls: 40, failed: 3,
      forward: { calls: 10, failed: 0, latencyMs: 10 }, reverse: { calls: 30, failed: 3, latencyMs: 20 },
    });
    expect(g.edges[0].latencyMs).toBeCloseTo(17.5);
  });

  it('groups 4+ external dependencies with the same callers, not fewer or different callers', () => {
    const hosts = ['h1', 'h2', 'h3', 'h4'];
    const stats = [
      ...hosts.flatMap((h) => [dep('a', h), dep('b', h, { calls: 5 })]),
      dep('a', 'solo'), dep('a', 'dbx', { depType: 'db' }),
    ];
    const g = buildServiceGraph(stats);
    const group = g.nodes.find((n) => n.kind === 'group')!;
    expect(group).toMatchObject({ name: '4 resources', members: hosts, calls: 60 });
    expect(g.nodes.find((n) => n.id === '>solo')).toBeDefined();
    expect(g.nodes.find((n) => n.id === '>h1')).toBeUndefined();
    expect(g.edges.filter((e) => e.target === group.id).map((e) => [e.source, e.calls]).sort()).toEqual([['a', 40], ['b', 20]]);
    expect(buildServiceGraph(stats, { group: false }).nodes.some((n) => n.kind === 'group')).toBe(false);
    expect(buildServiceGraph(stats.slice(0, 6)).nodes.some((n) => n.kind === 'group')).toBe(false);
  });

  it('adds producer -> topic -> consumer edges for sg (system) and raw (system/topic) names', () => {
    const consumers = [
      { system: 'kafka', topic: 'orders', service: 'acct', calls: 100, failed: 0, latencyMs: 2 },
      { system: 'kafka', topic: 'orders', service: 'fraud', calls: 10, failed: 1, latencyMs: 4 },
      { system: 'kafka', topic: 'other', service: 'acct', calls: 5, failed: 0, latencyMs: 2 },
    ];
    const sg = buildServiceGraph([dep('checkout', 'kafka', { depType: 'messaging', subtype: 'kafka' })], { consumers });
    expect(sg.edges.map((e) => e.id).sort()).toEqual(['>kafka~acct', '>kafka~fraud', 'checkout~>kafka']);
    expect(sg.edges.find((e) => e.target === 'acct')?.calls).toBe(105);
    expect(sg.nodes.find((n) => n.id === 'acct')).toMatchObject({ kind: 'service', calls: 105 });
    const raw = buildServiceGraph([dep('checkout', 'kafka/orders', { depType: 'messaging', subtype: 'kafka' })], { consumers });
    expect(raw.edges.find((e) => e.target === 'acct')?.calls).toBe(100);
  });
});

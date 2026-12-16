import { callStats, edgeAriaLabel, nodeNotes, nodeSubtitle } from '../serviceMap/flow/popover/stats';
import { GraphNode, ServiceGraph } from '../serviceMap/graph';
import { edgeDiscoverUrl, focusUrl, nodeUrls } from '../serviceMap/urls';

const node = (o: Partial<GraphNode>): GraphNode => ({ id: 'a', name: 'a', kind: 'service', calls: 0, failed: 0, latencyMs: null, ...o });

describe('popover stats', () => {
  it('formats latency, throughput per minute and failed rate', () => {
    const s = callStats(600, 6, 120, { rangeSeconds: 600 });
    expect(s.map((l) => l.value)).toEqual(['120 ms', '60 tpm', '1 %']);
  });
  it('prints dashes without data', () => {
    expect(callStats(0, 0, null, { rangeSeconds: 60 })[2].value).toBe('–');
  });
  it('names kind and subtype or language', () => {
    expect(nodeSubtitle(node({ kind: 'db', subtype: 'postgresql' }))).toBe('Database · postgresql');
    expect(nodeSubtitle(node({ language: 'go' }))).toBe('Service · go');
    expect(nodeNotes(node({}))).toEqual([]);
    expect(nodeNotes(node({ kind: 'db' }))).toHaveLength(1);
    expect(edgeAriaLabel('a', 'b')).toContain('from a to b');
  });
});

describe('popover urls', () => {
  const graph: ServiceGraph = {
    nodes: [node({ id: 'cart', name: 'cart' }), node({ id: '>pg', name: 'pg', kind: 'db' }), node({ id: 'g', name: '4 resources', kind: 'group' })],
    edges: [{ id: 'e', source: 'cart', target: '>pg', calls: 1, failed: 0, latencyMs: 1 }],
  };
  const ctx: any = { search: 'focus=x&hops=2&q=1', view: { columns: {} }, query: '', filters: [], timeRange: { from: 0, to: 1, raw: { from: 'now-1h', to: 'now' } } };
  it('keeps the search context but drops focus on detail links', () => {
    const links = nodeUrls(graph, ctx)(graph.nodes[1]);
    expect(links.details).toContain('dependencies/overview');
    expect(links.details).not.toContain('hops');
    expect(focusUrl('cart', ctx.search)).toContain('focus=cart');
  });
  it('has no details link for a group and filters Discover to client spans of callers', () => {
    expect(nodeUrls(graph, ctx)(graph.nodes[2]).details).toBe('');
    const url = decodeURIComponent(edgeDiscoverUrl(graph.edges[0], graph, ctx));
    expect(url).toContain('ServiceName:("cart")');
  });
});

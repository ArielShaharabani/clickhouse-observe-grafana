/**
 * DC-MAP-02 (nodes, edges, focus), re-based: pure post-processing of the edge list into the graph
 * the map draws. A name that appears as a caller, or as the target of an edge an instrumented
 * service answered, is a service; any other target is a dependency (database, queue, external host).
 */
import { DependencyType, EdgeStat } from '../contracts/serviceMap';

/** `group` = Kibana's grouped resources: several external backends with the same callers in one node. */
export type NodeKind = 'service' | DependencyType | 'group';

export interface GraphNode {
  /** Services keep their name; dependencies are prefixed so a service of the same name stays apart. */
  id: string;
  name: string;
  kind: NodeKind;
  /** Calls received over the range (0 for entry points nobody instrumented calls). */
  calls: number;
  failed: number;
  /** Average latency of the calls received, ms. */
  latencyMs: number | null;
  /** Dependency: the database / broker / protocol (postgresql, redis, kafka, grpc, http); icon and popover. */
  subtype?: string;
  /** Service: `telemetry.sdk.language` (java, go, dotnet, nodejs, python, webjs...); icon. */
  language?: string;
  /** Group: the dependency names it stands for. */
  members?: string[];
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  calls: number;
  failed: number;
  latencyMs: number | null;
  /** A->B and B->A drawn as one edge with arrows at both ends (Kibana's two-way request). */
  bidirectional?: boolean;
}

export interface ServiceGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export const DEPENDENCY_PREFIX = '>';

export interface GraphOptions {
  /** Only this node and what is within `hops` of it (either direction). */
  focus?: string;
  hops?: number;
}

export function buildServiceGraph(stats: EdgeStat[], options: GraphOptions = {}): ServiceGraph {
  const services = serviceNames(stats);
  const nodeId = (name: string) => (services.has(name) ? name : `${DEPENDENCY_PREFIX}${name}`);
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const received = new Map<string, { sumMs: number; timed: number }>();
  for (const e of stats) {
    const source = nodeId(e.source);
    const target = nodeId(e.target);
    ensureNode(nodes, source, e.source, 'service');
    const node = ensureNode(nodes, target, e.target, services.has(e.target) ? 'service' : e.depType);
    node.calls += e.calls;
    node.failed += e.failed;
    if (e.latencyMs !== null) {
      const r = received.get(target) ?? { sumMs: 0, timed: 0 };
      received.set(target, { sumMs: r.sumMs + e.latencyMs * e.calls, timed: r.timed + e.calls });
    }
    edges.push({ id: `${source}~${target}`, source, target, calls: e.calls, failed: e.failed, latencyMs: e.latencyMs });
  }
  for (const [id, r] of received) {
    const n = nodes.get(id);
    if (n && r.timed > 0) {
      n.latencyMs = r.sumMs / r.timed;
    }
  }
  const graph: ServiceGraph = { nodes: [...nodes.values()], edges: mergeEdges(edges) };
  return options.focus !== undefined ? focusGraph(graph, options.focus, options.hops ?? 1) : graph;
}

/** The node and everything within `hops` edges of it, ignoring edge direction. */
export function focusGraph(graph: ServiceGraph, focusName: string, hops: number): ServiceGraph {
  const start = graph.nodes.find((n) => n.name === focusName && n.kind === 'service') ?? graph.nodes.find((n) => n.name === focusName);
  if (!start) {
    return { nodes: [], edges: [] };
  }
  const keep = new Set([start.id]);
  let frontier = [start.id];
  for (let i = 0; i < Math.max(0, hops) && frontier.length > 0; i++) {
    const next: string[] = [];
    for (const e of graph.edges) {
      for (const [from, to] of [[e.source, e.target], [e.target, e.source]]) {
        if (frontier.includes(from) && !keep.has(to)) {
          keep.add(to);
          next.push(to);
        }
      }
    }
    frontier = next;
  }
  return {
    nodes: graph.nodes.filter((n) => keep.has(n.id)),
    edges: graph.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  };
}

function serviceNames(stats: EdgeStat[]): Set<string> {
  const names = new Set<string>();
  for (const e of stats) {
    names.add(e.source);
    if (!e.dependency) {
      names.add(e.target);
    }
  }
  return names;
}

function ensureNode(nodes: Map<string, GraphNode>, id: string, name: string, kind: NodeKind): GraphNode {
  const found = nodes.get(id);
  if (found) {
    // A dependency typed `external` by one edge takes the more specific type another edge knows.
    if (found.kind === 'external' && kind !== 'external') {
      found.kind = kind;
    }
    return found;
  }
  const node: GraphNode = { id, name, kind, calls: 0, failed: 0, latencyMs: null };
  nodes.set(id, node);
  return node;
}

/** Two stats rows can land on one edge (a virtual name resolved to a service): sum them. */
function mergeEdges(edges: GraphEdge[]): GraphEdge[] {
  const byId = new Map<string, GraphEdge>();
  for (const e of edges) {
    const prev = byId.get(e.id);
    if (!prev) {
      byId.set(e.id, { ...e });
      continue;
    }
    const calls = prev.calls + e.calls;
    const timed = (prev.latencyMs ?? 0) * prev.calls + (e.latencyMs ?? 0) * e.calls;
    byId.set(e.id, { ...prev, calls, failed: prev.failed + e.failed, latencyMs: calls > 0 ? timed / calls : null });
  }
  return [...byId.values()];
}

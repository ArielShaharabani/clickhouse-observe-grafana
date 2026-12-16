/** Where a map node's context-menu links lead (service overview, dependency detail, Discover, focus). */
import { TimeRange } from '@grafana/data';
import { DataView, FilterPill } from '../../types';
import { prefixRoute } from '../../utils/utils.routing';
import { APM_ROUTE, APM_URL, RAW_KIND } from '../constants';
import { discoverSpansUrl } from '../handoff';
import { GraphNode, ServiceGraph } from './graph';
import { NodeUrls } from './frames';

export interface UrlContext {
  /** Current query string: every link keeps the shared search context. */
  search: string;
  view: DataView;
  query: string;
  filters: FilterPill[];
  timeRange: TimeRange;
}

export function nodeUrls(graph: ServiceGraph, ctx: UrlContext): (node: GraphNode) => NodeUrls {
  return (node) => ({
    details: node.kind === 'service' ? serviceUrl(node.name, ctx.search) : dependencyUrl(node.name, ctx.search),
    discover: discoverUrl(node, graph, ctx),
    focus: focusUrl(node.name, ctx.search),
  });
}

export function serviceUrl(service: string, search: string): string {
  return `${prefixRoute(`${APM_ROUTE}/services/${encodeURIComponent(service)}/overview`)}?${keep(search).toString()}`;
}

export function dependencyUrl(dependency: string, search: string): string {
  const params = keep(search);
  params.set(APM_URL.dependency, dependency);
  return `${prefixRoute(`${APM_ROUTE}/dependencies/overview`)}?${params.toString()}`;
}

export function focusUrl(name: string, search: string): string {
  const params = keep(search);
  params.set(APM_URL.mapFocus, name);
  return `${prefixRoute(`${APM_ROUTE}/service-map`)}?${params.toString()}`;
}

/** A service: its spans. A dependency: the client spans of the services that call it. */
function discoverUrl(node: GraphNode, graph: ServiceGraph, ctx: UrlContext): string {
  const base = { view: ctx.view, search: ctx.query, filters: ctx.filters, timeRange: ctx.timeRange };
  if (node.kind === 'service') {
    return discoverSpansUrl({ ...base, service: node.name });
  }
  const callers = [...new Set(graph.edges.filter((e) => e.target === node.id).map((e) => e.source))];
  const names = callers.map((c) => `"${c.replace(/[\\"]/g, '\\$&')}"`).join(' or ');
  const kql = `ServiceName:(${names}) and SpanKind:${RAW_KIND.client}`;
  return discoverSpansUrl({ ...base, search: ctx.query.trim() ? `(${ctx.query.trim()}) and ${kql}` : kql });
}

function keep(search: string): URLSearchParams {
  const params = new URLSearchParams(search);
  // Focus and hops belong to the map page; other pages must not inherit them.
  params.delete(APM_URL.mapFocus);
  params.delete(APM_URL.mapHops);
  return params;
}

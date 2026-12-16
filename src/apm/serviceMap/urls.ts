/** Where a map node's and edge's popover links lead (service overview, dependency detail, Discover, focus). */
import { TimeRange } from '@grafana/data';
import { DataView, FilterPill } from '../../types';
import { prefixRoute } from '../../utils/utils.routing';
import { APM_ROUTE, APM_URL, RAW_KIND } from '../constants';
import { discoverSpansUrl } from '../handoff';
import { MapLinks } from './flow/model';
import { GraphEdge, GraphNode, ServiceGraph } from './graph';

export interface UrlContext {
  /** Current query string: every link keeps the shared search context. */
  search: string;
  view: DataView;
  query: string;
  filters: FilterPill[];
  timeRange: TimeRange;
}

export function nodeUrls(graph: ServiceGraph, ctx: UrlContext): (node: GraphNode) => MapLinks {
  return (node) => ({
    details: detailsUrl(node, ctx.search),
    discover: discoverUrl(node, graph, ctx),
    focus: focusUrl(node.name, ctx.search),
  });
}

/** An edge: the client spans of the calling service, the spans that made the calls the edge draws. */
export function edgeDiscoverUrl(edge: GraphEdge, graph: ServiceGraph, ctx: UrlContext): string {
  return clientSpansUrl([nameOf(graph, edge.source)], ctx);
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

/** Group nodes have no overview page: the link is empty and the popover hides the button. */
function detailsUrl(node: GraphNode, search: string): string {
  if (node.kind === 'group') {
    return '';
  }
  return node.kind === 'service' ? serviceUrl(node.name, search) : dependencyUrl(node.name, search);
}

/** A service: its spans. A dependency or group: the client spans of the services that call it. */
function discoverUrl(node: GraphNode, graph: ServiceGraph, ctx: UrlContext): string {
  if (node.kind === 'service') {
    return discoverSpansUrl({
      view: ctx.view,
      search: ctx.query,
      filters: ctx.filters,
      timeRange: ctx.timeRange,
      service: node.name,
    });
  }
  const callers = [...new Set(graph.edges.filter((e) => e.target === node.id).map((e) => nameOf(graph, e.source)))];
  return clientSpansUrl(callers, ctx);
}

function clientSpansUrl(callers: string[], ctx: UrlContext): string {
  const names = callers.map((c) => `"${c.replace(/[\\"]/g, '\\$&')}"`).join(' or ');
  const kql = `ServiceName:(${names}) and SpanKind:${RAW_KIND.client}`;
  const query = ctx.query.trim();
  return discoverSpansUrl({
    view: ctx.view,
    filters: ctx.filters,
    timeRange: ctx.timeRange,
    search: query ? `(${query}) and ${kql}` : kql,
  });
}

function nameOf(graph: ServiceGraph, id: string): string {
  return graph.nodes.find((n) => n.id === id)?.name ?? id;
}

function keep(search: string): URLSearchParams {
  const params = new URLSearchParams(search);
  // Focus and hops belong to the map page; other pages must not inherit them.
  params.delete(APM_URL.mapFocus);
  params.delete(APM_URL.mapHops);
  return params;
}

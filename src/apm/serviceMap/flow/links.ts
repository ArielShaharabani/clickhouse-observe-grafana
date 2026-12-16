/** Edge links the canvas builds itself (the popover owner's urls.ts has node links only). */
import { RAW_KIND } from '../../constants';
import { discoverSpansUrl } from '../../handoff';
import { GraphNode } from '../graph';
import { UrlContext } from '../urls';

/** Discover: the client spans of the calling service (the edge's calls). */
export function edgeDiscoverUrl(source: GraphNode, ctx: UrlContext): string {
  const escaped = source.name.replace(/[\\"]/g, '\\$&');
  const kql = `ServiceName:"${escaped}" and SpanKind:${RAW_KIND.client}`;
  const query = ctx.query.trim();
  return discoverSpansUrl({
    view: ctx.view,
    search: query ? `(${query}) and ${kql}` : kql,
    filters: ctx.filters,
    timeRange: ctx.timeRange,
  });
}

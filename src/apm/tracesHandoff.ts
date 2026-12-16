/**
 * Traces list -> Discover (APM-TRACES-01 "Explore traces"): the spans in the page's search context
 * with the columns Kibana's trace explorer opens with (time and service are Discover's core
 * columns): span name, kind, duration and status.
 */
import { makeColumnKey } from '../data/columns';
import { makeFilter } from '../sql/filters';
import { buildAppPageUrl } from '../state/sharedSearch';
import { ColumnType, SelectedColumn } from '../types';
import { ApmScope } from './handoff';

const EXPLORE_COLUMNS: Array<{ id: string; expr: string; name: string; type: ColumnType }> = [
  { id: 'SpanName', expr: 'SpanName', name: 'Span name', type: 'string' },
  { id: 'SpanKind', expr: 'SpanKind', name: 'Kind', type: 'exact' },
  { id: 'Duration', expr: 'Duration', name: 'Duration', type: 'number' },
  { id: 'StatusCode', expr: 'StatusCode', name: 'Status', type: 'exact' },
];

/** Discover on `scope`'s spans; `root` limits it to root spans (the list's rows) of a service + name. */
export function exploreTracesUrl(scope: ApmScope, root?: { service: string; name: string }): string {
  const filters = [...scope.filters];
  if (root) {
    filters.push(makeFilter('ServiceName', root.service, '='), makeFilter('SpanName', root.name, '='), makeFilter('ParentSpanId', '', '='));
  }
  return buildAppPageUrl('logs', {
    search: scope.search,
    filters,
    timeRange: scope.timeRange,
    viewId: scope.view.id,
    columns: exploreColumns(),
  });
}

export function exploreColumns(): SelectedColumn[] {
  return EXPLORE_COLUMNS.map((c) => ({
    id: c.id,
    key: makeColumnKey(c.id),
    sqlExpr: c.expr,
    displayName: c.name,
    type: c.type,
    isCore: false,
  }));
}

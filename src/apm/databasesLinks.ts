/** Links to the Databases pages and the Discover hand-off of one query; every link keeps the search context. */
import { prefixRoute } from '../utils/utils.routing';
import { APM_ROUTE, APM_URL, RAW_KIND } from './constants';
import { ApmScope, discoverSpansUrl } from './handoff';
import { isCommandSystem } from './sql/dbStatement';

/** Keys of one query / list page that must not leak into the next page. */
const SCOPED_KEYS = [
  APM_URL.dbQuery,
  APM_URL.dbSystem,
  APM_URL.dbNamespace,
  APM_URL.dbSort,
  APM_URL.page,
  APM_URL.spanId,
];

export interface DbTarget {
  pathname: string;
  search: string;
}

export function databasesLink(currentSearch: string): DbTarget {
  return { pathname: prefixRoute(`${APM_ROUTE}/databases`), search: withoutScoped(currentSearch).toString() };
}

/** The detail page of a query: the URL contract shared with the span flyout (`dbq`, `dbsys`). */
export function dbQueryLink(currentSearch: string, system: string, hash: string): DbTarget {
  const params = withoutScoped(currentSearch);
  params.set(APM_URL.dbQuery, hash);
  params.set(APM_URL.dbSystem, system);
  return { pathname: prefixRoute(`${APM_ROUTE}/databases/query`), search: params.toString() };
}

/** A trace, opened on the span that ran the query. */
export function dbTraceLink(currentSearch: string, traceId: string, spanId: string): DbTarget {
  const params = withoutScoped(currentSearch);
  params.set(APM_URL.spanId, spanId);
  return { pathname: prefixRoute(`${APM_ROUTE}/traces/${traceId}`), search: params.toString() };
}

/** KQL for the spans of one query: the system plus the statement (SQL) or the command (redis...). */
export function dbQueryKql(system: string, statement: string): string {
  const base = `SpanKind:${RAW_KIND.client} and (SpanAttributes.db.system:${quoteKql(system)} or SpanAttributes.db.system.name:${quoteKql(system)})`;
  if (isCommandSystem(system)) {
    return `${base} and SpanName:${quoteKql(statement.split(' ')[0])}`;
  }
  const text = quoteKql(statement.trim());
  return `${base} and (SpanAttributes.db.query.text:${text} or SpanAttributes.db.statement:${text})`;
}

export function dbQueryDiscoverUrl(scope: ApmScope, system: string, statement: string): string {
  const own = scope.search.trim();
  const kql = dbQueryKql(system, statement);
  return discoverSpansUrl({ ...scope, search: own ? `(${own}) and ${kql}` : kql });
}

function withoutScoped(currentSearch: string): URLSearchParams {
  const params = new URLSearchParams(currentSearch);
  SCOPED_KEYS.forEach((k) => params.delete(k));
  return params;
}

function quoteKql(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

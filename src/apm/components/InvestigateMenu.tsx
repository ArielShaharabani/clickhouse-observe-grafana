/**
 * "Investigate" dropdown (APM-TXN-09, APM-WATERFALL-06) on the trace sample card, the span flyout
 * and the operation sample. Items come from `investigateItems` and only exist when the data allows
 * them. Every in-app link keeps the page's search context.
 *
 * The service map has no trace filter here: "Show trace in service map" opens the map focused on
 * the span's service with one hop, which shows its direct callers and callees.
 */
import React from 'react';
import { dateTime, TimeRange } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import { Button, Dropdown, Menu } from '@grafana/ui';
import { useLocation } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { useApm } from '../ApmContext';
import { APM_ROUTE, APM_URL } from '../constants';
import { resourceLogsDiscoverUrl, traceDiscoverUrl } from '../handoff';
import { InvestigateItem, investigateItems, InvestigateTarget } from '../investigate';
import { useLogsScope } from '../state/useLogsScope';
import { traceLogsDiscoverUrl, traceLogsRange } from './TraceLogs';

interface Props {
  traceId: string;
  /** The span / sample's resource attributes; empty while unknown. */
  resource?: Record<string, string>;
  service: string | undefined;
  /** Trace window, ms. */
  start: number;
  end: number;
  /** The span the logs / Discover hand-offs narrow to (flyout only). */
  spanId?: string;
}

const MAP_HOPS = '1';
const DISCOVER_PADDING_MS = 60_000;

export function InvestigateMenu({ traceId, resource, service, start, end, spanId }: Props) {
  const { view } = useApm();
  const logsScope = useLogsScope();
  const location = useLocation();
  const items = investigateItems({ resource: resource ?? {}, service, hasLogsView: Boolean(logsScope.view) });
  const href = (target: InvestigateTarget): string => {
    switch (target.kind) {
      case 'traceLogs':
        return traceLogsDiscoverUrl(logsScope.view!, traceId, start, end, spanId, logsScope.roles.spanId);
      case 'resourceLogs':
        return resourceLogsDiscoverUrl(logsScope.view!, traceLogsRange(start, end), target.attribute, target.value);
      case 'metrics':
        return appHref(`services/${encodeURIComponent(service ?? '')}/metrics`, location.search, {
          [APM_URL.instance]: target.node,
        });
      case 'map':
        return appHref('service-map', location.search, {
          [APM_URL.mapFocus]: service ?? '',
          [APM_URL.mapHops]: MAP_HOPS,
        });
      case 'discover':
        return traceDiscoverUrl(view, paddedRange(start, end), traceId, spanId);
    }
  };

  const menu = (
    <Menu>
      {sections(items).map(([section, group]) => (
        <Menu.Group key={section} label={section}>
          {group.map((item) => (
            <Menu.Item
              key={item.id}
              label={item.label}
              data-testid={`apm-investigate-${item.id}`}
              onClick={() => locationService.push(href(item.target))}
            />
          ))}
        </Menu.Group>
      ))}
    </Menu>
  );

  return (
    <Dropdown overlay={menu} placement="bottom-end">
      <Button size="sm" variant="secondary" icon="angle-down" data-testid="apm-investigate-menu">
        Investigate
      </Button>
    </Dropdown>
  );
}

/** Items grouped by section, in first-seen order. */
function sections(items: InvestigateItem[]): Array<[string, InvestigateItem[]]> {
  const groups = new Map<string, InvestigateItem[]>();
  items.forEach((i) => groups.set(i.section, [...(groups.get(i.section) ?? []), i]));
  return Array.from(groups.entries());
}

function appHref(path: string, search: string, set: Record<string, string>): string {
  const params = new URLSearchParams(search);
  Object.entries(set).forEach(([k, v]) => params.set(k, v));
  return `${prefixRoute(`${APM_ROUTE}/${path}`)}?${params.toString()}`;
}

function paddedRange(start: number, end: number): TimeRange {
  const from = dateTime(start - DISCOVER_PADDING_MS);
  const to = dateTime(end + DISCOVER_PADDING_MS);
  return { from, to, raw: { from, to } };
}

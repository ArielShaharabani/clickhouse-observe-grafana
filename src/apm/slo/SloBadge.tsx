/** SLO status badges: one per SLO of a service, in the inventory row and the service map popover. */
import React from 'react';
import { Badge, BadgeColor } from '@grafana/ui';
import { Link } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { useApm } from '../ApmContext';
import { APM_ROUTE } from '../constants';
import { useApmSettings } from '../settings';
import { formatBudget, STATUS_LABEL } from './format';
import { slosOfService, Slo, SloStatus } from './model';
import { useSloView } from './useSloStates';

export const SLO_ROUTE = 'slos';

const STATUS_COLOR: Record<SloStatus, BadgeColor> = {
  healthy: 'green',
  atRisk: 'orange',
  breaching: 'red',
  noData: 'blue',
};

/** The SLO badges of a service; nothing when it has no SLO. */
export function ServiceSloBadges({ service }: { service: string }) {
  const slos = slosOfService(useApmSettings().slos, service);
  return (
    <span data-testid="apm-slo-badges">
      {slos.map((s) => (
        <SloBadge key={s.id} slo={s} />
      ))}
    </span>
  );
}

/** Popover line: the badges with the SLO names. */
export function ServiceSloRow({ service }: { service: string }) {
  const slos = slosOfService(useApmSettings().slos, service);
  if (slos.length === 0) {
    return null;
  }
  return (
    <div data-testid="apm-map-popover-slos">
      {slos.map((s) => (
        <div key={s.id}>
          <SloBadge slo={s} showName />
        </div>
      ))}
    </div>
  );
}

function SloBadge({ slo, showName }: { slo: Slo; showName?: boolean }) {
  const { search } = useApm();
  const { state, loading } = useSloView(slo, false);
  const status: SloStatus = state?.status ?? 'noData';
  const detail = state
    ? `${STATUS_LABEL[status]}: error budget ${formatBudget(state.budgetRemaining)}`
    : loading
      ? 'Loading'
      : 'No data';
  return (
    <Link
      to={{ pathname: prefixRoute(`${APM_ROUTE}/${SLO_ROUTE}`), search: search.params.toString() }}
      data-testid={`apm-slo-badge-${slo.name}`}
      aria-label={`SLO ${slo.name}: ${detail}`}
    >
      <Badge
        color={STATUS_COLOR[status]}
        icon="heart-rate"
        text={showName ? `${slo.name}: ${STATUS_LABEL[status]}` : STATUS_LABEL[status]}
        tooltip={`${slo.name} - ${detail}`}
      />
    </Link>
  );
}

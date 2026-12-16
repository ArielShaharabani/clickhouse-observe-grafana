/**
 * One service (behaviour-service-overview.md OVR-01..03): header with the service name, its tabs,
 * and the transaction type and comparison selects every tab shares. Tabs of later phases show a
 * placeholder.
 */
import React from 'react';
import { css } from '@emotion/css';
import { dateTime, GrafanaTheme2, TimeRange } from '@grafana/data';
import { Combobox, Icon, Tab, TabsBar, useStyles2 } from '@grafana/ui';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { useApm } from '../ApmContext';
import { APM_ROUTE, APM_URL } from '../constants';
import { transactionTypesQuery } from '../contracts/serviceOverview';
import { useContract } from '../contracts/useContract';
import { rangeSecondsOf } from '../sql/buckets';
import { AlertsMenu } from '../alerts/AlertsMenu';
import { ServiceAlertsTab } from '../alerts/ServiceAlertsTab';
import { InfrastructureTab } from './InfrastructureTab';
import { MetricsTab } from './MetricsTab';
import { ErrorGroupPage } from './ErrorGroupPage';
import { ErrorsTab } from './ErrorsTab';
import { ServiceDependenciesTab } from './ServiceDependenciesTab';
import { useLogsScope } from '../state/useLogsScope';
import { ServiceLogsTab } from './ServiceLogsTab';
import { ServiceOverview } from './ServiceOverview';
import { TransactionPage } from './TransactionPage';
import { TransactionsTab } from './TransactionsTab';

const SERVICE_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'dependencies', label: 'Dependencies' },
  { id: 'errors', label: 'Errors' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'infrastructure', label: 'Infrastructure' },
  { id: 'logs', label: 'Logs' },
  { id: 'alerts', label: 'Alerts' },
] as const;

/** Comparison offsets (Kibana's "Day before" / "Week before"); the exporter keeps 72 h. */
export const COMPARISONS = [
  { value: 'off', label: 'No comparison', seconds: 0 },
  { value: '1d', label: 'Day before', seconds: 86_400 },
  { value: '1w', label: 'Week before', seconds: 7 * 86_400 },
] as const;

export function ServicePage() {
  const styles = useStyles2(getStyles);
  const service = decodeURIComponent(useParams().service ?? '');
  const location = useLocation();
  const navigate = useNavigate();
  const { config, database, search, refreshNonce } = useApm();
  const logs = useLogsScope();
  const types = useContract(
    transactionTypesQuery({ database, tracesTable: config.logsTable, service }),
    config.datasourceUid,
    search.timeRange,
    refreshNonce
  );
  const transactionType = search.get(APM_URL.transactionType) ?? types.data?.[0] ?? 'request';
  const comparison = comparisonOf(search.get(APM_URL.comparison), search.timeRange);
  const base = `${APM_ROUTE}/services/${encodeURIComponent(service)}`;
  const tab = location.pathname.split(`/services/`)[1]?.split('/')[1] ?? 'overview';

  return (
    <div className={styles.page} data-testid="apm-service">
      <div className={styles.header}>
        <Link className={styles.back} to={{ pathname: prefixRoute(`${APM_ROUTE}/services`), search: location.search }}>
          <Icon name="arrow-left" /> Services
        </Link>
        <h2 className={styles.title}>{service}</h2>
        <div className={styles.controls}>
          <label className={styles.label} htmlFor="apm-txn-type">
            Transaction type
          </label>
          <Combobox
            id="apm-txn-type"
            width={20}
            value={transactionType}
            options={(types.data ?? [transactionType]).map((t) => ({ value: t, label: t }))}
            onChange={(o) => search.setApm({ [APM_URL.transactionType]: o.value })}
          />
          <label className={styles.label} htmlFor="apm-comparison">
            Comparison
          </label>
          <Combobox
            id="apm-comparison"
            width={20}
            value={comparison.value}
            options={COMPARISONS.map((c) => ({ value: c.value, label: c.label }))}
            onChange={(o) => search.setApm({ [APM_URL.comparison]: o.value })}
          />
          <AlertsMenu service={service} environment={search.environment} transactionType={transactionType} />
        </div>
      </div>
      <TabsBar>
        {SERVICE_TABS.filter((t) => t.id !== 'logs' || logs.view).map((t) => (
          <Tab
            key={t.id}
            label={t.label}
            active={tab === t.id}
            onChangeTab={() => navigate({ pathname: prefixRoute(`${base}/${t.id}`), search: location.search })}
          />
        ))}
      </TabsBar>
      <Routes>
        <Route
          path="overview"
          element={<ServiceOverview service={service} transactionType={transactionType} comparisonSeconds={comparison.seconds} />}
        />
        <Route path="transactions" element={<TransactionsTab service={service} transactionType={transactionType} />} />
        <Route path="transactions/view" element={<TransactionPage service={service} transactionType={transactionType} />} />
        <Route path="dependencies" element={<ServiceDependenciesTab service={service} />} />
        <Route path="errors" element={<ErrorsTab service={service} />} />
        <Route path="errors/:groupId" element={<ErrorGroupPage service={service} />} />
        <Route path="metrics" element={<MetricsTab service={service} />} />
        <Route path="infrastructure" element={<InfrastructureTab service={service} />} />
        <Route path="logs" element={<ServiceLogsTab service={service} />} />
        <Route path="alerts" element={<ServiceAlertsTab service={service} />} />
        <Route path="*" element={<Navigate to={{ pathname: prefixRoute(`${base}/overview`), search: location.search }} replace />} />
      </Routes>
    </div>
  );
}

/** The comparison in the URL; unset = "Day before" for ranges up to a day (Kibana's default), else off. */
export function comparisonOf(value: string | undefined, range: TimeRange) {
  const found = COMPARISONS.find((c) => c.value === value);
  if (found) {
    return found;
  }
  return rangeSecondsOf(range) <= 86_400 ? COMPARISONS[1] : COMPARISONS[0];
}

/** The range `seconds` earlier (the comparison query's range). */
export function shiftRange(range: TimeRange, seconds: number): TimeRange {
  const from = dateTime(range.from.valueOf() - seconds * 1000);
  const to = dateTime(range.to.valueOf() - seconds * 1000);
  return { from, to, raw: { from, to } };
}

const getStyles = (theme: GrafanaTheme2) => ({
  page: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(2)};
  `,
  header: css`
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: ${theme.spacing(2)};
  `,
  back: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
    color: ${theme.colors.text.secondary};
    &:hover {
      color: ${theme.colors.text.primary};
    }
  `,
  title: css`
    margin: 0;
    font-size: ${theme.typography.h3.fontSize};
  `,
  controls: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    margin-left: auto;
  `,
  label: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    margin: 0;
  `,
});

/**
 * Service Alerts tab (APM-SIG-10): the service's rules with their state, and the alert instances
 * that are firing or pending. Status filter defaults to "active" (firing + pending) as in Kibana.
 */
import React, { useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { dateTime, GrafanaTheme2 } from '@grafana/data';
import { config } from '@grafana/runtime';
import { Alert, Badge, BadgeColor, Combobox, IconButton, InteractiveTable, Stack, useStyles2 } from '@grafana/ui';
import { useApm } from '../ApmContext';
import { environmentLabel } from '../contracts/environments';
import { APM_URL, ENVIRONMENT_ALL } from '../constants';
import { deleteApmRule, setRulePaused } from './api';
import { ALERT_API } from './constants';
import { KIND_LABEL, KIND_UNIT } from './ruleModel';
import { RuleFlyout } from './RuleFlyout';
import { ApmAlertInstance, ApmRule, ApmRuleState } from './types';
import { useApmAlerts } from './useApmAlerts';

const STATUS_FILTERS = [
  { value: 'active', label: 'Active' },
  { value: 'all', label: 'All' },
  { value: 'recovered', label: 'Recovered' },
] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number]['value'];
const DEFAULT_STATUS: StatusFilter = 'active';
const FIRING = 'firing';
const PENDING = 'pending';

export function ServiceAlertsTab({ service }: { service: string }) {
  const styles = useStyles2(getStyles);
  const { search, refreshNonce } = useApm();
  const alerts = useApmAlerts(refreshNonce);
  const status = statusOf(search.get(APM_URL.alertStatus));
  const [editing, setEditing] = useState<ApmRule>();

  const rules = useMemo(
    () =>
      alerts.rules.filter(
        (r) =>
          r.params.service === service &&
          (search.environment === ENVIRONMENT_ALL ||
            r.params.environment === search.environment ||
            r.params.environment === ENVIRONMENT_ALL)
      ),
    [alerts.rules, service, search.environment]
  );
  const instances = useMemo(() => {
    const out: Array<{ rule: ApmRule; alert: ApmAlertInstance }> = [];
    for (const r of rules) {
      for (const a of alerts.states.get(r.uid)?.alerts ?? []) {
        out.push({ rule: r, alert: a });
      }
    }
    return out;
  }, [rules, alerts.states]);
  const shown = instances.filter(({ alert }) =>
    status === 'all' ? true : status === 'active' ? isActive(alert.state) : !isActive(alert.state)
  );

  return (
    <div className={styles.page} data-testid="apm-alerts-tab">
      <Stack gap={2} alignItems="center">
        <label className={styles.label} htmlFor="apm-alert-status">
          Status
        </label>
        <Combobox
          id="apm-alert-status"
          width={16}
          value={status}
          options={[...STATUS_FILTERS]}
          onChange={(o) => search.setApm({ [APM_URL.alertStatus]: o.value === DEFAULT_STATUS ? undefined : o.value })}
        />
        <span className={styles.label}>Environment: {environmentLabel(search.environment)}</span>
        <a className={styles.manage} href={`${config.appSubUrl}${ALERT_API.manageRules}`}>
          Manage rules in Grafana
        </a>
      </Stack>
      {alerts.error && (
        <Alert severity="error" title="Could not read Grafana alerting">
          {alerts.error}
        </Alert>
      )}

      <h4 className={styles.heading}>Alerts</h4>
      {shown.length === 0 ? (
        <div className={styles.empty} data-testid="apm-alerts-empty">
          No alerts match your search criteria. Rules that exceed their threshold show up here.
        </div>
      ) : (
        <InteractiveTable
          data-testid="apm-alerts-table"
          getRowId={(r: { rule: ApmRule; alert: ApmAlertInstance }) =>
            `${r.rule.uid}/${JSON.stringify(r.alert.labels)}`
          }
          data={shown}
          columns={[
            { id: 'status', header: 'Status', cell: ({ row }) => <StateBadge state={row.original.alert.state} /> },
            {
              id: 'since',
              header: 'Last status update',
              cell: ({ row }) => dateTime(row.original.alert.activeAt).format('YYYY-MM-DD HH:mm:ss'),
            },
            { id: 'rule', header: 'Rule name', cell: ({ row }) => row.original.rule.title },
            {
              id: 'group',
              header: 'Group',
              cell: ({ row }) => row.original.alert.labels.transaction || row.original.alert.labels.service || '',
            },
            { id: 'value', header: 'Reason', cell: ({ row }) => reason(row.original.rule, row.original.alert) },
          ]}
        />
      )}

      <h4 className={styles.heading}>Rules</h4>
      {alerts.loading && rules.length === 0 ? null : rules.length === 0 ? (
        <div className={styles.empty}>No alert rules for this service yet. Use the Alerts menu to create one.</div>
      ) : (
        // InteractiveTable does not forward data-testid.
        <div data-testid="apm-rules-table">
          <InteractiveTable
            getRowId={(r: ApmRule) => r.uid}
            data={rules}
            columns={[
              { id: 'name', header: 'Name', cell: ({ row }) => row.original.title },
              { id: 'type', header: 'Type', cell: ({ row }) => KIND_LABEL[row.original.params.kind] },
              {
                id: 'cond',
                header: 'Condition',
                cell: ({ row }) =>
                  `> ${row.original.params.threshold} ${KIND_UNIT[row.original.params.kind]} / ${row.original.params.windowSize}${row.original.params.windowUnit}`,
              },
              { id: 'every', header: 'Interval', cell: ({ row }) => `${row.original.params.intervalMinutes} m` },
              {
                id: 'state',
                header: 'State',
                cell: ({ row }) => <RuleState rule={row.original} state={alerts.states.get(row.original.uid)} />,
              },
              {
                id: 'actions',
                header: '',
                cell: ({ row }) => (
                  <Stack gap={0.5}>
                    <IconButton name="pen" tooltip="Edit rule" onClick={() => setEditing(row.original)} />
                    <IconButton
                      name={row.original.paused ? 'play' : 'pause'}
                      tooltip={row.original.paused ? 'Resume rule' : 'Pause rule'}
                      onClick={() => setRulePaused(row.original.uid, !row.original.paused).then(alerts.reload)}
                    />
                    <IconButton
                      name="trash-alt"
                      tooltip="Delete rule"
                      onClick={() => deleteApmRule(row.original.uid).then(alerts.reload)}
                    />
                  </Stack>
                ),
              },
            ]}
          />
        </div>
      )}
      {editing && (
        <RuleFlyout
          initial={editing.params}
          uid={editing.uid}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            alerts.reload();
          }}
        />
      )}
    </div>
  );
}

/** URL values are untrusted: anything unknown is the default. */
function statusOf(raw: string | undefined): StatusFilter {
  return STATUS_FILTERS.find((f) => f.value === raw)?.value ?? DEFAULT_STATUS;
}

function RuleState({ rule, state }: { rule: ApmRule; state: ApmRuleState | undefined }) {
  if (rule.paused) {
    return <Badge text="Paused" color="orange" />;
  }
  if (!state || state.lastEvaluation.startsWith('0001')) {
    return <Badge text="Not evaluated yet" color="blue" />;
  }
  if (state.health === 'error') {
    return <Badge text="Error" color="red" tooltip={state.lastError} />;
  }
  return <StateBadge state={state.state} />;
}

function StateBadge({ state }: { state: string }) {
  const color: BadgeColor = state === FIRING || state === 'alerting' ? 'red' : state === PENDING ? 'orange' : 'green';
  const text =
    state === 'alerting'
      ? 'Firing'
      : state === 'inactive' || state === 'normal'
        ? 'OK'
        : state.charAt(0).toUpperCase() + state.slice(1);
  return <Badge text={text} color={color} />;
}

function isActive(state: string): boolean {
  return state === FIRING || state === PENDING || state === 'alerting';
}

function reason(rule: ApmRule, alert: ApmAlertInstance): string {
  const value = Number(alert.value);
  const shown = Number.isFinite(value) ? `${Math.round(value * 100) / 100}` : alert.value;
  return `${KIND_LABEL[rule.params.kind]}: ${shown} ${KIND_UNIT[rule.params.kind]} is above ${rule.params.threshold}`;
}

const getStyles = (theme: GrafanaTheme2) => ({
  page: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
    padding-top: ${theme.spacing(1)};
  `,
  label: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    margin: 0;
  `,
  manage: css`
    margin-left: auto;
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  heading: css`
    margin: ${theme.spacing(1, 0, 0)};
  `,
  empty: css`
    padding: ${theme.spacing(3)};
    text-align: center;
    color: ${theme.colors.text.secondary};
    border: 1px dashed ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
});

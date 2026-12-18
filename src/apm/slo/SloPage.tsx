/**
 * SLOs page: one row per SLO with the SLI now, the target, the error budget left, the burn rate over
 * 1 h and 6 h, the status and a sparkline of the SLI. Create / edit / delete in a flyout (Admin only),
 * and "Create burn-rate alert" for everyone who may create alert rules.
 */
import React, { useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Badge, BadgeColor, Button, IconButton, LinkButton, Tooltip, useStyles2 } from '@grafana/ui';
import { errMsg } from '../../errMsg';
import { useApm } from '../ApmContext';
import { Spark } from '../components/Spark';
import { useApmSettings } from '../settings';
import { currentUserCanEditApm } from '../settingsStore';
import { createBurnRateAlert } from './alertRule';
import { formatBudget, formatBurn, formatSli, STATUS_LABEL } from './format';
import { isPartialWindow, LAB_RETENTION_HOURS, sliDescription, Slo, SloStatus, windowLabel } from './model';
import { SloFlyout } from './SloFlyout';
import { useSloView } from './useSloStates';

const STATUS_COLOR: Record<SloStatus, BadgeColor> = {
  healthy: 'green',
  atRisk: 'orange',
  breaching: 'red',
  noData: 'blue',
};
const MANAGE_RULES_URL = '/alerting/list?search=label:apm_kind%3Dapm.slo_burn_rate';

export function SloPage() {
  const styles = useStyles2(getStyles);
  const slos = useApmSettings().slos ?? [];
  const canEdit = currentUserCanEditApm();
  const [editing, setEditing] = useState<Slo | 'new'>();
  return (
    <div data-testid="apm-slos">
      <div className={styles.toolbar}>
        <span className={styles.muted}>
          {slos.length} {slos.length === 1 ? 'SLO' : 'SLOs'}. Raw spans are kept {LAB_RETENTION_HOURS} h in the lab: a
          longer window covers only the data that exists.
        </span>
        {canEdit && (
          <Button icon="plus" onClick={() => setEditing('new')} data-testid="apm-slo-create">
            Create SLO
          </Button>
        )}
      </div>
      {slos.length === 0 ? (
        <div className={styles.empty} data-testid="apm-slos-empty">
          <h4>No SLOs</h4>
          Set a target for a service&apos;s latency or availability and track its error budget.
          {canEdit ? ' Create an SLO to start.' : ''}
        </div>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Service</th>
              <th>SLI</th>
              <th>Target</th>
              <th>Error budget left</th>
              <th>Burn rate 1 h</th>
              <th>Burn rate 6 h</th>
              <th>Status</th>
              <th>SLI trend</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {slos.map((s) => (
              <SloRow key={s.id} slo={s} canEdit={canEdit} onEdit={() => setEditing(s)} />
            ))}
          </tbody>
        </table>
      )}
      {editing && <SloFlyout slo={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

function SloRow({ slo, canEdit, onEdit }: { slo: Slo; canEdit: boolean; onEdit: () => void }) {
  const styles = useStyles2(getStyles);
  const { state, loading, error, source, spark } = useSloView(slo, true);
  const status: SloStatus = state?.status ?? 'noData';
  const partial = state ? isPartialWindow(slo, state) : false;
  return (
    <tr data-testid={`apm-slo-row-${slo.name}`}>
      <td>
        <strong>{slo.name}</strong>
        <div className={styles.muted}>{sliDescription(slo)}</div>
      </td>
      <td>{slo.service}</td>
      <td data-testid="apm-slo-sli">
        {loading && !state ? '…' : error ? <span className={styles.muted}>Error</span> : formatSli(state?.sli ?? null)}
        {partial && state?.coveredHours !== null && (
          <Tooltip
            content={`Data covers ${Math.round(state?.coveredHours ?? 0)} h of the ${windowLabel(slo.windowHours)} window`}
          >
            <span className={styles.partial} data-testid="apm-slo-partial">
              {' '}
              (partial)
            </span>
          </Tooltip>
        )}
        {source && <div className={styles.muted}>{source === 'sm' ? 'spanmetrics' : 'raw spans'}</div>}
      </td>
      <td>
        {slo.target}%<div className={styles.muted}>{windowLabel(slo.windowHours)}</div>
      </td>
      <td data-testid="apm-slo-budget">{formatBudget(state?.budgetRemaining ?? null)}</td>
      <td>{formatBurn(state?.burn1h ?? null)}</td>
      <td>{formatBurn(state?.burn6h ?? null)}</td>
      <td>
        <Badge color={STATUS_COLOR[status]} text={STATUS_LABEL[status]} data-testid="apm-slo-status" />
      </td>
      <td>
        <Spark times={(spark ?? []).map((p) => p.time)} values={(spark ?? []).map((p) => p.sli)} width={120} />
      </td>
      <td className={styles.actions}>
        <AlertButton slo={slo} />
        {canEdit && <IconButton name="pen" tooltip="Edit SLO" onClick={onEdit} data-testid="apm-slo-edit" />}
      </td>
    </tr>
  );
}

/** Creates the SLO's burn-rate rule (14.4x over 1 h and 5 m); says what happened under the row's button. */
function AlertButton({ slo }: { slo: Slo }) {
  const { config, database } = useApm();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created: boolean } | { error: string }>();
  const create = () => {
    setBusy(true);
    createBurnRateAlert(slo, { datasourceUid: config.datasourceUid, database })
      .then((r) => setResult({ created: r.created }))
      .catch((e) => setResult({ error: errMsg(e) }))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <Button size="sm" variant="secondary" icon="bell" disabled={busy} onClick={create} data-testid="apm-slo-alert">
        Create burn-rate alert
      </Button>
      {result && 'error' in result && (
        <Alert severity="error" title="The alert could not be created" data-testid="apm-slo-alert-error">
          {result.error}
        </Alert>
      )}
      {result && 'created' in result && (
        <div data-testid="apm-slo-alert-done">
          {result.created ? 'Alert created. ' : 'This SLO already has a burn-rate alert. '}
          <LinkButton size="sm" fill="text" href={MANAGE_RULES_URL}>
            Manage rules
          </LinkButton>
        </div>
      )}
    </>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  toolbar: css`
    display: flex;
    gap: ${theme.spacing(2)};
    align-items: center;
    justify-content: space-between;
    margin-bottom: ${theme.spacing(2)};
  `,
  table: css`
    width: 100%;
    border-collapse: collapse;
    th,
    td {
      text-align: left;
      padding: ${theme.spacing(1)};
      border-bottom: 1px solid ${theme.colors.border.weak};
      vertical-align: top;
    }
  `,
  actions: css`
    display: flex;
    gap: ${theme.spacing(1)};
    align-items: flex-start;
    flex-wrap: wrap;
  `,
  muted: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  partial: css`
    color: ${theme.colors.warning.text};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  empty: css`
    padding: ${theme.spacing(4)};
    text-align: center;
    color: ${theme.colors.text.secondary};
  `,
});

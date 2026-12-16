/**
 * "Create rule" flyout (APM-SIG-09): the definition (service, type, environment, name, aggregation,
 * threshold, window), the schedule and alert delay, the notification (an existing Grafana contact
 * point, or a new email / webhook one: the deployment is air-gapped) and a preview of what the rule's
 * query returns right now.
 */
import React, { useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { Alert, Button, Combobox, Drawer, Field, Input, Stack, useStyles2 } from '@grafana/ui';
import { useApm } from '../ApmContext';
import { environmentLabel } from '../contracts/environments';
import { ContractQuery, Row, useContract } from '../contracts/useContract';
import { errMsg } from '../../errMsg';
import { formatDuration } from '../format';
import { createApmRule, createContactPoint, listContactPoints, RuleContext, updateApmRule } from './api';
import { CONTACT_POINT_TYPES, WINDOW_UNITS, WindowUnit } from './constants';
import { ALERT_LABEL_COLUMNS, executorSource, executorSql } from './executors';
import { KIND_LABEL, KIND_UNIT } from './ruleModel';
import { LatencyAggregation, RuleParams } from './types';
import { useAsync } from './useAsync';

interface Props {
  initial: RuleParams;
  /** Set when editing: the rule keeps its uid. */
  uid?: string;
  onClose: () => void;
  onSaved: () => void;
}

const AGGREGATIONS: Array<{ value: LatencyAggregation; label: string }> = [
  { value: 'avg', label: 'Average' },
  { value: 'p95', label: '95th percentile' },
  { value: 'p99', label: '99th percentile' },
];
const UNIT_LABELS: Record<WindowUnit, string> = { s: 'seconds', m: 'minutes', h: 'hours', d: 'days' };
const NO_CONTACT_POINT = '';
const NEW_CONTACT_POINT = '__new__';
const PREVIEW_LIMIT = 8;

export function RuleFlyout({ initial, uid, onClose, onSaved }: Props) {
  const styles = useStyles2(getStyles);
  const { config, database, search, refreshNonce } = useApm();
  const [p, setP] = useState<RuleParams>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [contact, setContact] = useState({
    name: '',
    type: 'email' as (typeof CONTACT_POINT_TYPES)[number],
    target: '',
  });
  const contactPoints = useAsync(listContactPoints, [saving]);
  const ctx: RuleContext = { datasourceUid: config.datasourceUid, database };
  const patch = (next: Partial<RuleParams>) => setP((cur) => ({ ...cur, ...next }));
  const creatingContact = p.contactPoint === NEW_CONTACT_POINT;

  const preview = useContract(previewQuery(database, p), config.datasourceUid, search.timeRange, refreshNonce);
  const invalid = !p.name.trim() || !(p.threshold >= 0) || p.windowSize < 1 || (creatingContact && (!contact.name.trim() || !contact.target.trim()));

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      const params = creatingContact ? { ...p, contactPoint: contact.name.trim() } : p;
      if (creatingContact) {
        await createContactPoint({ name: contact.name.trim(), type: contact.type, target: contact.target.trim() });
      }
      if (uid) {
        await updateApmRule(uid, params, ctx);
      } else {
        await createApmRule(params, ctx);
      }
      onSaved();
    } catch (e) {
      setError(errMsg(e));
      setSaving(false);
    }
  };

  return (
    <Drawer title={uid ? `Edit rule: ${KIND_LABEL[p.kind]}` : `Create rule: ${KIND_LABEL[p.kind]}`} onClose={onClose} size="md">
      <div className={styles.form} data-testid="apm-rule-flyout" onKeyDown={keepFlyoutOpen}>
        <h4 className={styles.section}>Definition</h4>
        <Field label="Rule name">
          <Input value={p.name} aria-label="Rule name" onChange={(e) => patch({ name: e.currentTarget.value })} />
        </Field>
        <div className={styles.facts}>
          <div>
            <div className={styles.factLabel}>Service</div>
            <div data-testid="apm-rule-service">{p.service}</div>
          </div>
          <div>
            <div className={styles.factLabel}>Environment</div>
            <div data-testid="apm-rule-environment">{environmentLabel(p.environment)}</div>
          </div>
        </div>
        {p.kind !== 'errorCount' && (
          <Stack gap={2} wrap="wrap">
            <Field label="Type">
              <Input
                value={p.transactionType}
                width={22}
                placeholder="request or messaging; empty = all"
                aria-label="Transaction type"
                onChange={(e) => patch({ transactionType: e.currentTarget.value })}
              />
            </Field>
            <Field label="Name">
              <Input
                value={p.transactionName}
                width={30}
                placeholder="empty = all transactions"
                aria-label="Transaction name"
                onChange={(e) => patch({ transactionName: e.currentTarget.value })}
              />
            </Field>
          </Stack>
        )}
        <Stack gap={2} wrap="wrap" alignItems="flex-end">
          {p.kind === 'latency' && (
            <Field label="When">
              <Combobox
                width={22}
                value={p.aggregation}
                options={AGGREGATIONS}
                onChange={(o) => patch({ aggregation: o.value as LatencyAggregation })}
                id="apm-rule-agg"
              />
            </Field>
          )}
          <Field label={`Is above (${KIND_UNIT[p.kind]})`}>
            <Input
              type="number"
              min={0}
              width={14}
              value={p.threshold}
              aria-label="Threshold"
              onChange={(e) => patch({ threshold: Number(e.currentTarget.value) })}
            />
          </Field>
          <Field label="For the last">
            <Stack gap={1}>
              <Input
                type="number"
                min={1}
                width={10}
                value={p.windowSize}
                aria-label="Window size"
                onChange={(e) => patch({ windowSize: Number(e.currentTarget.value) })}
              />
              <Combobox
                width={14}
                value={p.windowUnit}
                options={(Object.keys(WINDOW_UNITS) as WindowUnit[]).map((u) => ({ value: u, label: UNIT_LABELS[u] }))}
                onChange={(o) => patch({ windowUnit: o.value as WindowUnit })}
                id="apm-rule-unit"
              />
            </Stack>
          </Field>
        </Stack>
        <Preview rows={preview.data} loading={preview.loading} error={preview.error} params={p} />

        <h4 className={styles.section}>Schedule</h4>
        <Stack gap={2} wrap="wrap">
          <Field label="Check every (minutes)">
            <Input
              type="number"
              min={1}
              width={12}
              value={p.intervalMinutes}
              aria-label="Check every"
              onChange={(e) => patch({ intervalMinutes: Math.max(1, Number(e.currentTarget.value)) })}
            />
          </Field>
          <Field label="Alert after N consecutive matches">
            <Input
              type="number"
              min={1}
              width={12}
              value={p.alertDelay}
              aria-label="Alert delay"
              onChange={(e) => patch({ alertDelay: Math.max(1, Number(e.currentTarget.value)) })}
            />
          </Field>
        </Stack>

        <h4 className={styles.section}>Notification</h4>
        <Field label="Contact point" description="Grafana contact points (email or webhook). Empty: the notification policy decides.">
          <Combobox
            width={40}
            value={p.contactPoint}
            id="apm-rule-contact"
            options={[
              { value: NO_CONTACT_POINT, label: 'Notification policy default' },
              ...(contactPoints.data ?? []).map((c) => ({ value: c, label: c })),
              { value: NEW_CONTACT_POINT, label: 'New contact point…' },
            ]}
            onChange={(o) => patch({ contactPoint: o.value })}
          />
        </Field>
        {creatingContact && (
          <Stack gap={2} wrap="wrap">
            <Field label="Name">
              <Input
                width={22}
                aria-label="Contact point name"
                value={contact.name}
                onChange={(e) => setContact({ ...contact, name: e.currentTarget.value })}
              />
            </Field>
            <Field label="Type">
              <Combobox
                width={16}
                id="apm-rule-contact-type"
                value={contact.type}
                options={CONTACT_POINT_TYPES.map((t) => ({ value: t, label: t }))}
                onChange={(o) => setContact({ ...contact, type: o.value as (typeof CONTACT_POINT_TYPES)[number] })}
              />
            </Field>
            <Field label={contact.type === 'email' ? 'Addresses (; separated)' : 'Webhook URL'}>
              <Input
                width={36}
                aria-label="Contact point target"
                value={contact.target}
                onChange={(e) => setContact({ ...contact, target: e.currentTarget.value })}
              />
            </Field>
          </Stack>
        )}

        {error && (
          <Alert severity="error" title="The rule could not be saved">
            {error}
          </Alert>
        )}
        <Stack gap={1}>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={invalid || saving} data-testid="apm-rule-save">
            {saving ? 'Saving…' : uid ? 'Save rule' : 'Create rule'}
          </Button>
        </Stack>
      </div>
    </Drawer>
  );
}

/** Esc inside an open dropdown closes the dropdown only, not the flyout (and the form with it). */
function keepFlyoutOpen(e: React.KeyboardEvent) {
  if (e.key === 'Escape' && (e.target as HTMLElement).getAttribute('aria-expanded') === 'true') {
    e.stopPropagation();
  }
}

/** The groups the rule's query returns now, with the ones above the threshold marked. */
function Preview({ rows, loading, error, params }: { rows: PreviewRow[] | undefined; loading: boolean; error?: string; params: RuleParams }) {
  const styles = useStyles2(getStyles);
  if (error) {
    return (
      <Alert severity="warning" title="Preview failed">
        {error}
      </Alert>
    );
  }
  const shown = (rows ?? []).slice(0, PREVIEW_LIMIT);
  return (
    <div className={styles.preview} data-testid="apm-rule-preview">
      <div className={styles.previewTitle}>
        {loading
          ? 'Evaluating…'
          : `Current value over the last ${params.windowSize}${params.windowUnit} (${executorSource(params) === 'sm' ? 'spanmetrics' : 'raw spans'})`}
      </div>
      {!loading && shown.length === 0 && <div className={styles.muted}>No data in the window: the rule would not fire.</div>}
      {shown.map((r) => (
        <div key={`${r.service}/${r.transaction}`} className={r.value > params.threshold ? styles.above : undefined}>
          <span>{r.transaction || r.service}</span>
          <span className={styles.value}>{formatValue(r.value, params)}</span>
        </div>
      ))}
    </div>
  );
}

interface PreviewRow {
  service: string;
  transaction: string;
  value: number;
}

function previewQuery(database: string, p: RuleParams): ContractQuery<PreviewRow[]> {
  return {
    id: 'DC-ALERT-PREVIEW',
    source: executorSource(p),
    sql: executorSql(database, p),
    map: (rows: Row[]) =>
      rows.map((r) => ({
        service: String(r[ALERT_LABEL_COLUMNS.service] ?? ''),
        transaction: String(r[ALERT_LABEL_COLUMNS.transaction] ?? ''),
        value: Number(r.value ?? 0),
      })),
  };
}

function formatValue(v: number, p: RuleParams): string {
  if (p.kind === 'latency') {
    return formatDuration(v);
  }
  return p.kind === 'failedRate' ? `${v} %` : String(v);
}

const getStyles = (theme: GrafanaTheme2) => ({
  form: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  facts: css`
    display: flex;
    gap: ${theme.spacing(4)};
  `,
  factLabel: css`
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    margin-bottom: ${theme.spacing(0.5)};
  `,
  section: css`
    margin: ${theme.spacing(1, 0, 0)};
    font-size: ${theme.typography.h5.fontSize};
  `,
  preview: css`
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1)};
    font-size: ${theme.typography.bodySmall.fontSize};
    > div {
      display: flex;
      justify-content: space-between;
      gap: ${theme.spacing(2)};
    }
  `,
  previewTitle: css`
    color: ${theme.colors.text.secondary};
    margin-bottom: ${theme.spacing(0.5)};
  `,
  muted: css`
    color: ${theme.colors.text.secondary};
  `,
  above: css`
    color: ${theme.colors.error.text};
  `,
  value: css`
    font-variant-numeric: tabular-nums;
  `,
});

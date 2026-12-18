/**
 * Create / edit flyout of an SLO: name, service, optional transaction type and name, the SLI (latency
 * under a threshold, or availability), the target and the window. Saving writes the SLO into the APM
 * settings and reloads (settingsStore.ts), like service groups.
 */
import React, { useState } from 'react';
import { Alert, Button, Combobox, Drawer, Field, Input, RadioButtonGroup, Stack } from '@grafana/ui';
import { errMsg } from '../../errMsg';
import { useApm } from '../ApmContext';
import { useContract } from '../contracts/useContract';
import { serviceNamesQuery } from '../alerts/serviceNames';
import { useApmSettings } from '../settings';
import { saveApmSettings } from '../settingsStore';
import {
  DEFAULT_SLO_TARGET,
  DEFAULT_SLO_WINDOW_HOURS,
  DEFAULT_THRESHOLD_MS,
  LAB_RETENTION_HOURS,
  newSloId,
  Slo,
  SloSli,
  sloError,
  SLO_WINDOWS,
} from './model';

interface Props {
  /** The SLO to edit; undefined = create. */
  slo?: Slo;
  onClose: () => void;
}

const SLI_OPTIONS: Array<{ label: string; value: SloSli; description: string }> = [
  { label: 'Latency', value: 'latency', description: 'Share of transactions faster than a threshold' },
  { label: 'Availability', value: 'availability', description: 'Share of transactions that did not fail' },
];
const WINDOW_OPTIONS = SLO_WINDOWS.map((w) => ({ label: w.label, value: w.hours }));

export function SloFlyout({ slo, onClose }: Props) {
  const { config, database, search, refreshNonce } = useApm();
  const stored = useApmSettings().slos ?? [];
  const [name, setName] = useState(slo?.name ?? '');
  const [service, setService] = useState(slo?.service ?? '');
  const [transactionType, setTransactionType] = useState(slo?.transactionType ?? '');
  const [transactionName, setTransactionName] = useState(slo?.transactionName ?? '');
  const [sli, setSli] = useState<SloSli>(slo?.sli ?? 'availability');
  const [thresholdMs, setThresholdMs] = useState(String(slo?.thresholdMs ?? DEFAULT_THRESHOLD_MS));
  const [target, setTarget] = useState(String(slo?.target ?? DEFAULT_SLO_TARGET));
  const [windowHours, setWindowHours] = useState(slo?.windowHours ?? DEFAULT_SLO_WINDOW_HOURS);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const services = useContract(serviceNamesQuery(database), config.datasourceUid, search.timeRange, refreshNonce);

  const draft = { name, service, sli, thresholdMs: Number(thresholdMs), target: Number(target), windowHours };
  const problem = sloError(draft);

  const write = (next: Slo[]) => {
    setSaving(true);
    setSaveError(undefined);
    saveApmSettings({ slos: next })
      .then(() => window.location.reload())
      .catch((e) => {
        setSaveError(errMsg(e));
        setSaving(false);
      });
  };
  const onSave = () => {
    const next: Slo = {
      id: slo?.id ?? newSloId(),
      name: name.trim(),
      service,
      transactionType: transactionType.trim(),
      transactionName: transactionName.trim(),
      sli,
      ...(sli === 'latency' ? { thresholdMs: Number(thresholdMs) } : {}),
      target: Number(target),
      windowHours,
      createdAt: slo?.createdAt ?? new Date().toISOString(),
    };
    write(slo ? stored.map((s) => (s.id === next.id ? next : s)) : [...stored, next]);
  };
  const onDelete = () => write(stored.filter((s) => s.id !== slo?.id));

  const serviceOptions = Array.from(new Set([...(services.data ?? []), ...(service ? [service] : [])])).map((s) => ({
    value: s,
    label: s,
  }));

  return (
    <Drawer title={slo ? 'Edit SLO' : 'Create SLO'} size="md" onClose={onClose}>
      <div data-testid="apm-slo-flyout">
        <Field label="Name" invalid={name !== '' && !name.trim()} error="Please provide a valid name value">
          <Input
            aria-label="SLO name"
            data-testid="apm-slo-name"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </Field>
        <Field label="Service">
          <Combobox
            aria-label="SLO service"
            id="apm-slo-service"
            value={service || null}
            placeholder="Select a service"
            loading={services.loading}
            options={serviceOptions}
            onChange={(o) => setService(o.value)}
          />
        </Field>
        <Stack gap={2} wrap="wrap">
          <Field label="Transaction type" description="Empty = all">
            <Input
              aria-label="SLO transaction type"
              width={22}
              placeholder="request or messaging"
              value={transactionType}
              onChange={(e) => setTransactionType(e.currentTarget.value)}
            />
          </Field>
          <Field label="Transaction name" description="Empty = all">
            <Input
              aria-label="SLO transaction name"
              width={30}
              placeholder="GET /api"
              value={transactionName}
              onChange={(e) => setTransactionName(e.currentTarget.value)}
            />
          </Field>
        </Stack>
        <Field label="SLI type">
          <RadioButtonGroup options={SLI_OPTIONS} value={sli} onChange={setSli} aria-label="SLI type" />
        </Field>
        {sli === 'latency' && (
          <Field label="Latency threshold (ms)" description="A transaction is good when it takes at most this long">
            <Input
              aria-label="SLO latency threshold"
              type="number"
              width={16}
              value={thresholdMs}
              onChange={(e) => setThresholdMs(e.currentTarget.value)}
            />
          </Field>
        )}
        <Field label="Target (%)" description="Share of good transactions to keep, e.g. 99.5">
          <Input
            aria-label="SLO target"
            data-testid="apm-slo-target"
            type="number"
            step="0.1"
            width={16}
            value={target}
            onChange={(e) => setTarget(e.currentTarget.value)}
          />
        </Field>
        <Field label="Time window">
          <RadioButtonGroup
            options={WINDOW_OPTIONS}
            value={windowHours}
            onChange={setWindowHours}
            aria-label="SLO window"
          />
        </Field>
        {windowHours > LAB_RETENTION_HOURS && (
          <Alert severity="info" title="The window is longer than the data kept" data-testid="apm-slo-retention">
            Raw spans are kept for {LAB_RETENTION_HOURS} hours. The SLI covers only the data that exists; the list says
            how much of the window it spans.
          </Alert>
        )}
        {saveError && (
          <Alert severity="error" title="The SLO could not be saved">
            {saveError}
          </Alert>
        )}
        <Stack gap={1} justifyContent="space-between">
          <div>
            {slo && (
              <Button
                variant="destructive"
                icon="trash-alt"
                disabled={saving}
                onClick={onDelete}
                data-testid="apm-slo-delete"
              >
                Delete SLO
              </Button>
            )}
          </div>
          <Stack gap={1}>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={Boolean(problem) || saving}
              onClick={onSave}
              data-testid="apm-slo-save"
              title={problem ?? undefined}
            >
              Save SLO
            </Button>
          </Stack>
        </Stack>
      </div>
    </Drawer>
  );
}

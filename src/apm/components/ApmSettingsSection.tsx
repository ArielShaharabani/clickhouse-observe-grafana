/**
 * Configuration page section for APM (feature 7): the data views APM reads. Shared views only:
 * every user must see the same APM, and personal views live in one browser.
 */
import React from 'react';
import { Combobox, Field, FieldSet } from '@grafana/ui';
import { DataView } from '../../types';
import { LOGS_TABLE, TRACES_TABLE } from '../constants';
import { ApmSettings, resolveApmSettings } from '../settings';

interface Props {
  views: DataView[];
  value: ApmSettings;
  onChange: (next: ApmSettings) => void;
}

const AUTO = '';

export function ApmSettingsSection({ views, value, onChange }: Props) {
  const resolved = resolveApmSettings(value, views);
  const options = [
    { value: AUTO, label: 'Automatic' },
    ...views.map((v) => ({ value: v.id, label: v.name, description: `${v.database}.${v.logsTable}` })),
  ];
  return (
    <FieldSet label="APM">
      <Field
        label="Traces data view"
        description={`Raw spans for the APM pages. Automatic = the first shared view on ${TRACES_TABLE}${
          resolved.tracesView ? ` (now: ${resolved.tracesView.name})` : ' (none found)'
        }. The spanmetrics and service graph tables are read from the same database.`}
      >
        <Combobox
          aria-label="APM traces data view"
          width={40}
          options={options}
          value={value.tracesViewId ?? AUTO}
          onChange={(o) => onChange({ ...value, tracesViewId: o?.value || undefined })}
        />
      </Field>
      <Field
        label="Logs data view"
        description={`Service logs and trace logs. Automatic = the first shared view on ${LOGS_TABLE}${
          resolved.logsView ? ` (now: ${resolved.logsView.name})` : ' (none found)'
        }.`}
      >
        <Combobox
          aria-label="APM logs data view"
          width={40}
          options={options}
          value={value.logsViewId ?? AUTO}
          onChange={(o) => onChange({ ...value, logsViewId: o?.value || undefined })}
        />
      </Field>
    </FieldSet>
  );
}

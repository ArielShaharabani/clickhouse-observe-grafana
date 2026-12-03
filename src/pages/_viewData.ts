/**
 * Which data view a set of results belongs to. Rows and discovered fields of the previous data view
 * must not render under the next one (wrong columns, wrong fields) while the new ones load.
 */
import { discoveryKey } from '../components/FieldsContext';
import { SourceConfig } from '../types';

/** Identifies the table plus the column mapping a result set was read with. */
export function viewDataKey(config: SourceConfig): string {
  return `${discoveryKey(config)}|${JSON.stringify(config.columns)}`;
}

/** True when results read with `rowsKey` belong to another view than `config`. */
export function rowsAreStale(rowsKey: string, config: SourceConfig): boolean {
  return rowsKey !== viewDataKey(config);
}

/** True when `fieldsFor` (the discovery key of the published fields) is another table than `config`'s. */
export function fieldsAreStale(fieldsFor: string, config: SourceConfig): boolean {
  return fieldsFor !== '' && fieldsFor !== discoveryKey(config);
}

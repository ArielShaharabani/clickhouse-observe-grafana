/**
 * Fields the APM search bar offers that are not columns of the traces table. Kibana's dependency
 * pages filter on `span.destination.service.resource` (APM-DEPMAP-02): here it is the destination
 * expression the dependency contracts name an exit span by, so typing it suggests the destinations
 * seen in the range and filtering on it narrows every APM page the same way.
 */
import { FieldModel } from '../sql/fieldModel';
import { DESTINATION } from './sql/dependency';

export const DESTINATION_FIELD_NAME = 'span.destination.service.resource';

const DESTINATION_FIELD: FieldModel = {
  id: `virtual:${DESTINATION_FIELD_NAME}`,
  name: DESTINATION_FIELD_NAME,
  displayName: DESTINATION_FIELD_NAME,
  sqlExpr: DESTINATION,
  type: 'string',
  source: 'column',
  rawType: 'String',
};

/** The discovered fields plus the virtual ones (once each). */
export function withVirtualFields(fields: FieldModel[]): FieldModel[] {
  return fields.some((f) => f.id === DESTINATION_FIELD.id) ? fields : [...fields, DESTINATION_FIELD];
}

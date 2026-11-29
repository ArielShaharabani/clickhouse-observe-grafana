/**
 * The fields discovered for a table, remembered per browser so the field list shows at once on the
 * next visit while discovery refreshes it (FieldsContext). One storage entry per table (a load
 * parses only its own table), a few tables, a size cap each.
 */
import { FieldModel } from '../sql/fieldModel';

const PREFIX = 'poortuna-clickhouse-observe:fields:';
const INDEX = 'poortuna-clickhouse-observe:fields-index';
const MAX_TABLES = 12;
/** Characters of JSON per table (a few thousand fields). */
const MAX_CHARS = 400_000;

const isField = (f: unknown): f is FieldModel =>
  !!f &&
  typeof f === 'object' &&
  typeof (f as FieldModel).id === 'string' &&
  typeof (f as FieldModel).name === 'string' &&
  typeof (f as FieldModel).displayName === 'string' &&
  typeof (f as FieldModel).sqlExpr === 'string';

function readIndex(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(INDEX) ?? '[]');
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export function loadFieldSnapshot(key: string): FieldModel[] | undefined {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PREFIX + key) ?? 'null');
    return Array.isArray(list) && list.length > 0 && list.every(isField) ? list : undefined;
  } catch {
    return undefined;
  }
}

export function saveFieldSnapshot(key: string, fields: FieldModel[]): void {
  const text = fields.length > 0 ? JSON.stringify(fields) : '';
  if (!text || text.length > MAX_CHARS) {
    return;
  }
  const index = [...readIndex().filter((k) => k !== key), key];
  try {
    for (const old of index.splice(0, Math.max(0, index.length - MAX_TABLES))) {
      localStorage.removeItem(PREFIX + old);
    }
    localStorage.setItem(PREFIX + key, text);
    localStorage.setItem(INDEX, JSON.stringify(index));
  } catch {
    // storage full or unavailable: the next visit discovers again
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {}
  }
}

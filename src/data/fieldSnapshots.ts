/**
 * The fields discovered for a table, remembered per browser so the field list shows at once on the
 * next visit while discovery refreshes it (FieldsContext). Bounded: a few tables, a size cap each.
 */
import { FieldModel } from '../sql/fieldModel';

const KEY = 'poortuna-clickhouse-observe:field-snapshots';
const MAX_TABLES = 12;
/** Characters of JSON per table (a few thousand fields). */
const MAX_CHARS = 400_000;

type Store = Record<string, FieldModel[]>;

function read(): Store {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Store) : {};
  } catch {
    return {};
  }
}

const isField = (f: unknown): f is FieldModel =>
  !!f &&
  typeof f === 'object' &&
  typeof (f as FieldModel).id === 'string' &&
  typeof (f as FieldModel).name === 'string' &&
  typeof (f as FieldModel).displayName === 'string' &&
  typeof (f as FieldModel).sqlExpr === 'string';

export function loadFieldSnapshot(key: string): FieldModel[] | undefined {
  const list = read()[key];
  return Array.isArray(list) && list.length > 0 && list.every(isField) ? list : undefined;
}

export function saveFieldSnapshot(key: string, fields: FieldModel[]): void {
  if (fields.length === 0 || JSON.stringify(fields).length > MAX_CHARS) {
    return;
  }
  const store = read();
  delete store[key];
  const entries = [...Object.entries(store), [key, fields] as const].slice(-MAX_TABLES);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // storage full: drop the oldest half and keep this one
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries.slice(-Math.ceil(entries.length / 2)))));
    } catch {
      // unavailable: the next visit discovers again
    }
  }
}

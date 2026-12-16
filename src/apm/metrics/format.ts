/** Value formatting of the Metrics / Infrastructure tables (same formatter as Visualize). */
import { formatValue, ValueFormat } from '../../lens/metricOptions';
import { NOT_AVAILABLE } from '../format';

export type CellFormat = 'bytes' | 'percent' | 'number' | 'cores';

const FORMATS: Record<CellFormat, ValueFormat> = {
  bytes: { id: 'bytes', decimals: 1 },
  percent: { id: 'percent', decimals: 1 },
  number: { id: 'custom', pattern: '0,0.[00]' },
  cores: { id: 'custom', pattern: '0.000' },
};

export function formatCell(v: number | null | undefined, format: CellFormat): string {
  return v === null || v === undefined ? NOT_AVAILABLE : formatValue(v, FORMATS[format], String);
}

/** `ea78e92c-c4d9-...` -> `ea78e92c...` (APM-MET-05). */
export function shortInstance(v: string): string {
  return v.length > 12 ? `${v.slice(0, 8)}...` : v;
}

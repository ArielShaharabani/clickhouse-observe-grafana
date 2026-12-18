/** Display text of SLO numbers. */
import { SloStatus } from './model';

export const STATUS_LABEL: Record<SloStatus, string> = {
  healthy: 'Healthy',
  atRisk: 'At risk',
  breaching: 'Breaching',
  noData: 'No data',
};
const EMPTY = '-';

/** SLI percent with up to 3 decimals so 99.95 does not round to 100. */
export function formatSli(v: number | null): string {
  return v === null ? EMPTY : `${trim(v, 3)}%`;
}

export function formatBudget(v: number | null): string {
  return v === null ? EMPTY : `${Math.round(v)}%`;
}

export function formatBurn(v: number | null): string {
  return v === null ? EMPTY : `${trim(v, 1)}x`;
}

function trim(v: number, digits: number): string {
  return String(Number(v.toFixed(digits)));
}

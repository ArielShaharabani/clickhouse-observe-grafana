/**
 * Number formats of the APM tables and charts (Kibana's asDuration / asTransactionRate / asPercent,
 * behaviour-global-inventory.md GLOBAL-05). Empty values print as an en dash.
 */
export const NOT_AVAILABLE = '–';

/** Milliseconds as μs / ms / s / min, 1-3 significant digits like Kibana. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return NOT_AVAILABLE;
  }
  if (ms < 1) {
    return `${round(ms * 1000)} μs`;
  }
  if (ms < 1000) {
    return `${round(ms)} ms`;
  }
  if (ms < 60_000) {
    return `${round(ms / 1000)} s`;
  }
  return `${round(ms / 60_000)} min`;
}

/** Transactions per minute. */
export function formatThroughput(tpm: number | null | undefined): string {
  if (tpm === null || tpm === undefined || !Number.isFinite(tpm)) {
    return NOT_AVAILABLE;
  }
  if (tpm > 0 && tpm < 0.1) {
    return '< 0.1 tpm';
  }
  return `${round(tpm)} tpm`;
}

/** A 0..1 rate as a percentage; tiny non-zero rates are not shown as 0 %. */
export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) {
    return NOT_AVAILABLE;
  }
  const pct = rate * 100;
  if (pct > 0 && pct < 0.1) {
    return '< 0.1 %';
  }
  return `${round(pct)} %`;
}

/** Up to one decimal under 100, whole numbers above, thousands separated. */
function round(n: number): string {
  const digits = Math.abs(n) < 10 ? 1 : 0;
  return n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

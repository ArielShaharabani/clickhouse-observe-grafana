/**
 * SLOs (Kibana APM SLOs, decision P2 option b): a target on a service level indicator (SLI) over a
 * window, stored in the APM settings (jsonData.apm.slos). Pure maths here: the SLI, the error budget,
 * the burn rate and the status. The SQL is in sql.ts, the burn-rate alert in alertRule.ts.
 *
 * SLI = good / total transactions. The error budget is the share of bad transactions the target
 * allows (1 - target). Burn rate = observed bad share / allowed bad share: 1 uses the budget exactly
 * over the window, 14.4 over 1 h empties a 30-day budget in 2 days (the Google SRE page threshold).
 */

export type SloSli = 'latency' | 'availability';

export interface Slo {
  id: string;
  name: string;
  service: string;
  /** '' = every transaction type. */
  transactionType: string;
  /** '' = every transaction. */
  transactionName: string;
  sli: SloSli;
  /** Latency SLI: a transaction is good when it takes at most this many ms. */
  thresholdMs?: number;
  /** Target, percent of good transactions (e.g. 99.5). */
  target: number;
  /** Rolling window in hours. */
  windowHours: number;
  createdAt?: string;
}

export const SLO_WINDOWS: Array<{ hours: number; label: string }> = [
  { hours: 1, label: 'Last hour (rolling)' },
  { hours: 24, label: 'Last day (rolling)' },
  { hours: 24 * 7, label: '7 days' },
  { hours: 24 * 30, label: '30 days' },
];
export const DEFAULT_SLO_WINDOW_HOURS = 24 * 7;
export const DEFAULT_SLO_TARGET = 99.5;
export const DEFAULT_THRESHOLD_MS = 500;
/** Raw spans of the lab are kept this long; windows beyond it are only partly covered by data. */
export const LAB_RETENTION_HOURS = 72;
export const MIN_TARGET = 50;
export const MAX_TARGET = 99.999;

/** Burn rate periods of the list (hours). */
export const BURN_WINDOW_LONG_HOURS = 6;
export const BURN_WINDOW_SHORT_HOURS = 1;
/** The burn-rate alert: 14.4x over 1 h AND over 5 m (Google SRE page rule). */
export const ALERT_BURN_RATE = 14.4;
export const ALERT_LONG_MINUTES = 60;
export const ALERT_SHORT_MINUTES = 5;

/** Budget left under this share (percent), or a 6 h burn at or above 1, is "at risk". */
export const AT_RISK_BUDGET_PERCENT = 20;
export const AT_RISK_BURN = 1;

const MS_PER_HOUR = 3_600_000;
const MINUTE_SLACK_HOURS = 1 / 60;

export type SloStatus = 'healthy' | 'atRisk' | 'breaching' | 'noData';

/** Good and total transactions of one period. */
export interface Counts {
  good: number;
  total: number;
}

/** What the summary query returns for one SLO: the window and the burn periods. */
export interface SloCounts {
  window: Counts;
  last1h: Counts;
  last6h: Counts;
  last5m: Counts;
  /** Epoch ms of the first data point in the window, null without data. */
  firstSeen: number | null;
}

export interface SloState {
  /** Percent, null without transactions. */
  sli: number | null;
  /** Percent of the budget left (negative once exhausted), null without data. */
  budgetRemaining: number | null;
  burn1h: number | null;
  burn6h: number | null;
  status: SloStatus;
  /** Hours of the window the data actually covers (less than the window when retention is shorter). */
  coveredHours: number | null;
}

/** SLI in percent; null for no transactions. */
export function sliPercent(c: Counts): number | null {
  return c.total > 0 ? (100 * c.good) / c.total : null;
}

/** The allowed share of bad transactions, 0..1. */
export function budgetFraction(target: number): number {
  return Math.max(0, 1 - target / 100);
}

/** Observed bad share over the allowed one; null without transactions or without budget (target 100). */
export function burnRate(c: Counts, target: number): number | null {
  const budget = budgetFraction(target);
  if (c.total <= 0 || budget <= 0) {
    return null;
  }
  return (1 - c.good / c.total) / budget;
}

/** Percent of the error budget left over the window: 100 with no bad transaction, 0 at the target, below 0 beyond it. */
export function budgetRemainingPercent(c: Counts, target: number): number | null {
  const burn = burnRate(c, target);
  return burn === null ? null : 100 * (1 - burn);
}

export function sloStatus(budgetRemaining: number | null, burn6h: number | null): SloStatus {
  if (budgetRemaining === null) {
    return 'noData';
  }
  if (budgetRemaining <= 0) {
    return 'breaching';
  }
  return budgetRemaining < AT_RISK_BUDGET_PERCENT || (burn6h ?? 0) >= AT_RISK_BURN ? 'atRisk' : 'healthy';
}

export function sloState(slo: Slo, counts: SloCounts, now: number = Date.now()): SloState {
  const budgetRemaining = budgetRemainingPercent(counts.window, slo.target);
  const burn6h = burnRate(counts.last6h, slo.target);
  const covered =
    counts.firstSeen === null ? null : Math.min(slo.windowHours, Math.max(0, (now - counts.firstSeen) / MS_PER_HOUR));
  return {
    sli: sliPercent(counts.window),
    budgetRemaining,
    burn1h: burnRate(counts.last1h, slo.target),
    burn6h,
    status: sloStatus(budgetRemaining, burn6h),
    coveredHours: covered,
  };
}

/** True when the data covers clearly less of the window than asked (a minute of slack for the flush grid). */
export function isPartialWindow(slo: Slo, state: SloState): boolean {
  return state.coveredHours !== null && state.coveredHours < slo.windowHours - MINUTE_SLACK_HOURS;
}

/** Why an SLO cannot be saved, null when valid. */
export function sloError(
  slo: Pick<Slo, 'name' | 'service' | 'sli' | 'thresholdMs' | 'target' | 'windowHours'>
): string | null {
  if (!slo.name.trim()) {
    return 'Please provide a valid name value';
  }
  if (!slo.service.trim()) {
    return 'Select a service';
  }
  if (!(slo.target >= MIN_TARGET && slo.target <= MAX_TARGET)) {
    return `Target must be between ${MIN_TARGET} and ${MAX_TARGET} percent`;
  }
  if (slo.sli === 'latency' && !(Number(slo.thresholdMs) > 0)) {
    return 'The latency threshold must be above 0 ms';
  }
  return SLO_WINDOWS.some((w) => w.hours === slo.windowHours) ? null : 'Pick a window';
}

export function windowLabel(hours: number): string {
  return SLO_WINDOWS.find((w) => w.hours === hours)?.label ?? `${hours} h`;
}

/** One-line description of the SLI: what counts as good. */
export function sliDescription(slo: Pick<Slo, 'sli' | 'thresholdMs'>): string {
  return slo.sli === 'latency' ? `Transactions faster than ${slo.thresholdMs} ms` : 'Transactions that did not fail';
}

/** The SLOs of a service, in settings order. */
export function slosOfService(slos: Slo[] | undefined, service: string): Slo[] {
  return (slos ?? []).filter((s) => s.service === service);
}

/** The worst status of several SLOs (breaching > at risk > healthy > no data). */
export function worstStatus(statuses: SloStatus[]): SloStatus {
  for (const s of ['breaching', 'atRisk', 'healthy'] as const) {
    if (statuses.includes(s)) {
      return s;
    }
  }
  return 'noData';
}

export function newSloId(now: number = Date.now()): string {
  return `slo_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/** Keeps only well-formed SLOs from stored settings (a hand-edited jsonData must not break the page). */
export function readSlos(raw: unknown): Slo[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter(isSlo)
    .map((s) => ({ ...s, transactionType: s.transactionType ?? '', transactionName: s.transactionName ?? '' }));
}

function isSlo(v: unknown): v is Slo {
  const s = v as Partial<Slo> | null;
  return (
    !!s &&
    typeof s.id === 'string' &&
    typeof s.name === 'string' &&
    typeof s.service === 'string' &&
    (s.sli === 'latency' || s.sli === 'availability') &&
    typeof s.target === 'number' &&
    typeof s.windowHours === 'number'
  );
}

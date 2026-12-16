import { WindowUnit } from './constants';

export type AlertKind = 'latency' | 'failedRate' | 'errorCount';
export type LatencyAggregation = 'avg' | 'p95' | 'p99';

/** What a rule stores (Kibana: serviceName, environment, transactionType, transactionName, aggregationType, threshold, window). */
export interface RuleParams {
  kind: AlertKind;
  name: string;
  service: string;
  /** ENVIRONMENT_ALL / ENVIRONMENT_NOT_DEFINED / a name. */
  environment: string;
  /** '' = every type. Not used by error count rules. */
  transactionType: string;
  /** '' = every transaction. Not used by error count rules. */
  transactionName: string;
  aggregation: LatencyAggregation;
  threshold: number;
  windowSize: number;
  windowUnit: WindowUnit;
  intervalMinutes: number;
  alertDelay: number;
  /** Grafana contact point; '' = the notification policy tree decides. */
  contactPoint: string;
}

/** A rule as the Alerts tab shows it. */
export interface ApmRule {
  uid: string;
  title: string;
  params: RuleParams;
  paused: boolean;
  group: string;
}

/** An evaluated rule: the Grafana state plus its firing / pending alert instances. */
export interface ApmRuleState {
  uid: string;
  /** Grafana rule health / state: inactive, pending, firing. */
  state: string;
  health: string;
  lastError: string;
  lastEvaluation: string;
  alerts: ApmAlertInstance[];
}

export interface ApmAlertInstance {
  state: string;
  activeAt: string;
  /** The metric value that crossed the threshold. */
  value: string;
  labels: Record<string, string>;
}

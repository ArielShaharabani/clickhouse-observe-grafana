/**
 * APM alert rules (APM-SIG-09 / APM-SIG-10) as Grafana Alerting rules. The rule is the Grafana
 * rule: our parameters live in an annotation as JSON, the labels make the rules findable.
 * Air-gapped: notifications go to Grafana contact points (email, webhook); no SaaS channel types.
 */

/** Folder that holds every APM rule (created on first use). */
export const ALERT_FOLDER_UID = 'apm-alerts';
export const ALERT_FOLDER_TITLE = 'APM alerts';

/** Evaluation group of the rules (one interval per group, so the group name carries it). */
export const ALERT_GROUP_PREFIX = 'apm-';

/** Rule labels. `apm` = "true" marks our rules; the rest drive the Alerts tab filter. */
export const ALERT_LABEL = {
  apm: 'apm',
  kind: 'apm_kind',
  service: 'apm_service',
  type: 'apm_txn_type',
  environment: 'apm_env',
} as const;
/** Annotation holding the JSON of the rule parameters. */
export const ALERT_PARAMS_ANNOTATION = 'apm_params';
export const ALERT_SUMMARY_ANNOTATION = 'summary';
/** The evaluated metric value of the group (the Reduce stage), as text. */
export const ALERT_VALUE_ANNOTATION = 'apm_value';

/** Grafana alerting HTTP API (same-origin, session auth). */
export const ALERT_API = {
  rules: '/api/v1/provisioning/alert-rules',
  folders: '/api/folders',
  contactPoints: '/api/v1/provisioning/contact-points',
  folderGroups: `/api/v1/provisioning/folder/${ALERT_FOLDER_UID}/rule-groups`,
  states:'/api/prometheus/grafana/api/v1/rules',
  /** Where "Manage rules" goes: Grafana's rule list narrowed to APM rules. */
  manageRules: '/alerting/list?search=label:apm%3Dtrue',
} as const;

/** Refs of the three expression stages in a rule. */
export const ALERT_REF = { query: 'A', reduce: 'B', threshold: 'C' } as const;

/** Window units (Kibana: seconds / minutes / hours / days). */
export const WINDOW_UNITS = { s: 1, m: 60, h: 3600, d: 86_400 } as const;
export type WindowUnit = keyof typeof WINDOW_UNITS;

/** Below this window the 60 s spanmetrics flush grid is too coarse: rules read raw spans (rebase signals-alerts, DC-ALERT-07). */
export const ALERT_MIN_SM_WINDOW_SECONDS = 120;

/** Rule type defaults (behaviour-signals-alerts.md APM-SIG-09). */
export const ALERT_DEFAULTS = {
  latency: { threshold: 1500, unit: 'ms' },
  failedRate: { threshold: 30, unit: '%' },
  errorCount: { threshold: 25, unit: 'errors' },
  windowSize: 5,
  windowUnit: 'm',
  intervalMinutes: 1,
  /** Consecutive failing evaluations before it fires ("Alert after 1 consecutive matches"). */
  alertDelay: 1,
} as const;

/** Kibana rule type ids, kept in the rule for parity and so a later export can map them back. */
export const ALERT_RULE_TYPE_ID = {
  latency: 'apm.transaction_duration',
  failedRate: 'apm.transaction_error_rate',
  errorCount: 'apm.error_rate',
} as const;

/** Contact point types offered by the rule form (no SaaS channels: the deployment is air-gapped). */
export const CONTACT_POINT_TYPES = ['email', 'webhook'] as const;

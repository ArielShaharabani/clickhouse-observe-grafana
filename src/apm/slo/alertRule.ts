/**
 * "Create burn-rate alert" of an SLO: a Grafana-managed rule built by the alerts module (same folder,
 * labels and annotations, so firing alerts map to the service). Multi-window: it fires when the burn
 * rate is above 14.4x over the last hour AND the last 5 minutes (alerts/ruleModel.ts, burnSql.ts).
 */
import { createApmRule, listApmRules, RuleContext } from '../alerts/api';
import { defaultParams } from '../alerts/ruleModel';
import { ApmRule, RuleParams } from '../alerts/types';
import { ENVIRONMENT_ALL } from '../constants';
import { ALERT_BURN_RATE, ALERT_LONG_MINUTES, ALERT_SHORT_MINUTES, Slo } from './model';

/** The rule parameters of an SLO's burn-rate alert. */
export function burnRateParams(slo: Slo): RuleParams {
  const base = defaultParams('sloBurnRate', {
    service: slo.service,
    environment: ENVIRONMENT_ALL,
    transactionType: slo.transactionType,
  });
  return {
    ...base,
    name: `SLO burn rate | ${slo.name}`,
    transactionType: slo.transactionType,
    transactionName: slo.transactionName,
    threshold: ALERT_BURN_RATE,
    slo: { slo, longMinutes: ALERT_LONG_MINUTES, shortMinutes: ALERT_SHORT_MINUTES },
  };
}

/** The existing burn-rate rule of an SLO, if any. */
export function findBurnRateRule(rules: ApmRule[], sloId: string): ApmRule | undefined {
  return rules.find((r) => r.params.kind === 'sloBurnRate' && r.params.slo?.slo.id === sloId);
}

/** Creates the rule unless the SLO already has one; resolves to the rule and whether it was created. */
export async function createBurnRateAlert(
  slo: Slo,
  ctx: RuleContext
): Promise<{ rule: ApmRule | null; created: boolean }> {
  const existing = findBurnRateRule(await listApmRules(), slo.id);
  if (existing) {
    return { rule: existing, created: false };
  }
  return { rule: await createApmRule(burnRateParams(slo), ctx), created: true };
}

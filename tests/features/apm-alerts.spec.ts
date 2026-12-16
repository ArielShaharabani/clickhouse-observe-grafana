import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// APM alert rules (APM-SIG-09 / 10): header Alerts menu, rule flyout prefilled from the service,
// creation as a Grafana alert rule, per-service Alerts tab. Needs the OTel lab datasource, the APM
// data views and a service with traffic (payment).

const APP = '/a/poortuna-clickhouse-observe-app';
const OVERVIEW = `${APP}/apm/services/payment/overview?ds=shared_apm_traces&from=now-30m&to=now`;
const ALERTS = `${APP}/apm/services/payment/alerts?ds=shared_apm_traces&from=now-30m&to=now`;
const RULE_NAME = 'e2e latency payment';

test.describe('APM alerts', () => {
  // A failed run stops before its own clean-up: delete rules left behind by earlier runs.
  test.beforeEach(async ({ page }) => {
    const rules: Array<{ uid: string; title: string }> = await (await page.request.get('/api/v1/provisioning/alert-rules')).json();
    for (const r of rules.filter((x) => x.title === RULE_NAME)) {
      await page.request.delete(`/api/v1/provisioning/alert-rules/${r.uid}`);
    }
  });
  test('creates a latency rule from the Alerts menu and lists it on the Alerts tab', async ({ page }) => {
    await page.goto(OVERVIEW);
    await page.getByTestId('apm-alerts-menu').click();
    await expect(page.getByRole('menuitem', { name: 'Create error count rule' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Manage rules' })).toBeVisible();
    await page.getByText('Create threshold rule').hover();
    await page.getByRole('menuitem', { name: 'Latency' }).click();

    const flyout = page.getByTestId('apm-rule-flyout');
    await expect(flyout.getByRole('textbox', { name: 'Rule name' })).toHaveValue('Latency threshold | payment');
    await expect(flyout.getByRole('spinbutton', { name: 'Threshold' })).toHaveValue('1500');
    await expect(flyout.getByRole('spinbutton', { name: 'Window size' })).toHaveValue('5');
    await expect(page.getByTestId('apm-rule-preview')).toBeVisible();

    await flyout.getByRole('textbox', { name: 'Rule name' }).fill(RULE_NAME);
    await page.getByTestId('apm-rule-save').click();
    await expect(flyout).toBeHidden();

    await page.goto(ALERTS);
    await expect(page.getByTestId('apm-rules-table')).toContainText(RULE_NAME);

    // clean up: delete the rule again
    await page.getByRole('button', { name: 'Delete rule' }).first().click();
    await expect(page.getByText('No alert rules for this service yet', { exact: false })).toBeVisible();
  });

  test('shows the empty state when no alert is active', async ({ page }) => {
    await page.goto(ALERTS);
    await expect(page.getByTestId('apm-alerts-tab')).toBeVisible();
    await expect(page.getByTestId('apm-alerts-empty')).toBeVisible();
  });
});

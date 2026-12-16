import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// APM Metrics and Infrastructure tabs (features 12, 15). Needs the OpenTelemetry lab data
// (docs/dev/pending/APM-METRICS.md); not run by the agent.

const APM = '/a/poortuna-clickhouse-observe-app/apm';

test.describe('APM metrics', () => {
  test('a JVM service gets the Java dashboard with its instances table', async ({ page }) => {
    await page.goto(`${APM}/services/kafka/metrics`);
    await expect(page.getByTestId('apm-metrics')).toBeVisible();
    await expect(page.getByText('Runtime: Java (JVM)')).toBeVisible();
    await expect(page.getByTestId('apm-metrics-instances')).toBeVisible();
    await expect(page.getByTestId('apm-metric-J03')).toBeVisible();
  });

  test('selecting an instance writes inst to the URL', async ({ page }) => {
    await page.goto(`${APM}/services/payment/metrics`);
    await page.getByTestId('apm-metrics-instances').getByRole('button', { pressed: false }).first().click();
    await expect(page).toHaveURL(/inst=/);
  });

  test('split by instance is shareable', async ({ page }) => {
    await page.goto(`${APM}/services/kafka/metrics?split=inst`);
    await expect(page.getByLabel('Split by instance')).toBeChecked();
  });

  test('a service without runtime metrics shows the generic page and the catalog', async ({ page }) => {
    await page.goto(`${APM}/services/shipping/metrics`);
    await expect(page.getByTestId('apm-metrics-generic')).toBeVisible();
    await expect(page.getByTestId('apm-metrics-catalog')).toBeVisible();
  });

  test('requests section shows operations', async ({ page }) => {
    await page.goto(`${APM}/services/frontend/metrics`);
    await expect(page.getByTestId('apm-metrics-requests')).toBeVisible();
    await expect(page.getByTestId('apm-metrics-operations')).toBeVisible();
  });

  test('infrastructure lists containers with CPU and memory sources', async ({ page }) => {
    await page.goto(`${APM}/services/kafka/infrastructure`);
    await expect(page.getByTestId('apm-infrastructure')).toBeVisible();
    await expect(page.getByTestId('apm-infra-table')).toBeVisible();
    await expect(page.getByTestId('apm-metric-I02')).toBeVisible();
  });
});

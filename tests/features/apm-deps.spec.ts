import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// APM dependencies (feature 11): inventory, dependency detail, operation, service Dependencies tab.
// Needs the OpenTelemetry lab data (docs/dev/pending/APM-DEPS.md); not run by the agent.

const APM = '/a/poortuna-clickhouse-observe-app/apm';

test.describe('APM dependencies', () => {
  test('inventory lists backends and opens a dependency', async ({ page }) => {
    await page.goto(`${APM}/dependencies`);
    await expect(page.getByTestId('apm-dependencies')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Latency (avg.)' })).toBeVisible();
    await page.getByRole('link', { name: 'postgresql' }).first().click();
    await expect(page).toHaveURL(/dependencies\/overview\?.*dep=postgresql/);
    await expect(page.getByRole('heading', { name: 'postgresql' })).toBeVisible();
    await expect(page.getByTestId('apm-dep-chart-latency')).toBeVisible();
    await expect(page.getByTestId('apm-dep-upstream')).toBeVisible();
  });

  test('operations tab links to an operation with samples', async ({ page }) => {
    await page.goto(`${APM}/dependencies/operations?dep=postgresql`);
    await expect(page.getByTestId('apm-dep-operations')).toBeVisible();
    await page.getByTestId('apm-dep-operations').getByRole('link').first().click();
    await expect(page).toHaveURL(/dependencies\/operation\?.*op=/);
    await expect(page.getByTestId('apm-latency-distribution')).toBeVisible();
    await expect(page.getByTestId('apm-dep-sample-pager')).toContainText(/1 of/);
  });

  test('a dependency without a name goes back to the inventory', async ({ page }) => {
    await page.goto(`${APM}/dependencies/overview`);
    await expect(page.getByTestId('apm-dependencies')).toBeVisible();
  });

  test('service Dependencies tab shows time spent and the table', async ({ page }) => {
    await page.goto(`${APM}/services/checkout/dependencies`);
    await expect(page.getByTestId('apm-time-spent')).toBeVisible();
    await expect(page.getByTestId('apm-service-dependencies-table')).toBeVisible();
  });
});

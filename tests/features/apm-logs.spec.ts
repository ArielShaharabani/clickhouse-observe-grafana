import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// APM logs (feature 20): service Logs tab (events / patterns). Needs the OpenTelemetry lab data
// (docs/dev/pending/APM-LOGS.md); not run by the agent.

const APM = '/a/poortuna-clickhouse-observe-app/apm';

test.describe('APM logs', () => {
  test('service Logs tab shows the volume by level and the log events', async ({ page }) => {
    await page.goto(`${APM}/services/frontend/logs`);
    await expect(page.getByTestId('apm-service-logs')).toBeVisible();
    await expect(page.getByTestId('apm-logs-volume')).toBeVisible();
    await expect(page.getByTestId('apm-logs-panel')).toBeVisible();
  });

  test('mode switch writes mode=patterns to the URL and lists patterns', async ({ page }) => {
    await page.goto(`${APM}/services/accounting/logs`);
    await page.getByRole('combobox', { name: 'Logs mode' }).click();
    await page.getByRole('option', { name: 'Log patterns' }).click();
    await expect(page).toHaveURL(/mode=patterns/);
    await expect(page.getByTestId('apm-logs-patterns')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Events' })).toBeVisible();
  });

  test('Open in Discover carries the service pill', async ({ page }) => {
    await page.goto(`${APM}/services/frontend/logs`);
    await page.getByRole('button', { name: 'Open in Discover' }).click();
    await expect(page).toHaveURL(/\/logs\?/);
    await expect(page).toHaveURL(/ServiceName/);
  });
});

import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// Overview bottom row (D4): errors, dependencies and service map panels.
// Needs the OpenTelemetry lab data; not run by the agent.

const APM = '/a/poortuna-clickhouse-observe-app/apm';
/** Lab data source and a live range (the plugin's default range is the fixture week, no lab data). */
const LAB = 'ds=shared_apm_traces&from=now-1h&to=now';

test.skip(!process.env.APM_LAB, 'needs the OpenTelemetry lab (APM_LAB=1)');

test.describe('APM overview panels', () => {
  test('the three panels render under the charts', async ({ page }) => {
    await page.goto(`${APM}/services/ad/overview?${LAB}`);
    await expect(page.getByTestId('apm-overview-errors')).toBeVisible();
    await expect(page.getByTestId('apm-overview-dependencies')).toBeVisible();
    await expect(page.getByTestId('apm-overview-map')).toBeVisible();
  });

  test('View errors opens the Errors tab', async ({ page }) => {
    await page.goto(`${APM}/services/ad/overview?${LAB}`);
    await page.getByTestId('apm-overview-errors').getByRole('link', { name: 'View errors' }).click();
    await expect(page).toHaveURL(/\/services\/ad\/errors/);
    await expect(page.getByTestId('apm-errors')).toBeVisible();
  });

  test('View dependencies opens the Dependencies tab', async ({ page }) => {
    await page.goto(`${APM}/services/ad/overview?${LAB}`);
    await page.getByTestId('apm-overview-dependencies').getByRole('link', { name: 'View dependencies' }).click();
    await expect(page).toHaveURL(/\/services\/ad\/dependencies/);
    await expect(page.getByTestId('apm-service-dependencies')).toBeVisible();
  });

  test('Open service map focuses the map on the service', async ({ page }) => {
    await page.goto(`${APM}/services/ad/overview?${LAB}`);
    await page.getByTestId('apm-overview-map').getByRole('link', { name: 'Open service map' }).click();
    await expect(page).toHaveURL(/service-map.*focus=ad/);
    await expect(page.getByTestId('apm-service-map')).toBeVisible();
  });
});

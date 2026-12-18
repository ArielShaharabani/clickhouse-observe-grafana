import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// SLOs: create one through the flyout, see it listed with its SLI and status, delete it.
// Saving writes the plugin settings and reloads the page. Needs an admin and the APM lab.

const APP = '/a/poortuna-clickhouse-observe-app';
test.skip(!process.env.APM_LAB, 'needs the OpenTelemetry lab (APM_LAB=1)');

const SLOS = `${APP}/apm/slos?ds=shared_apm_traces&from=now-1h&to=now`;
const NAME = `e2e-slo-${Date.now()}`;

test('creates an SLO, lists it with its SLI and deletes it', async ({ page }) => {
  await page.goto(SLOS);
  await page.getByTestId('apm-slo-create').click();
  await page.getByTestId('apm-slo-name').fill(NAME);
  await page.getByLabel('SLO service').click();
  await page.getByRole('option', { name: 'checkout' }).click();
  await page.getByTestId('apm-slo-target').fill('99');
  await page.getByLabel('Last day (rolling)').check({ force: true });
  await page.getByTestId('apm-slo-save').click();

  // The page reloads with the SLO stored in the settings.
  const row = page.getByTestId(`apm-slo-row-${NAME}`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId('apm-slo-sli')).toContainText('%');
  await expect(row.getByTestId('apm-slo-status')).toBeVisible();

  await row.getByTestId('apm-slo-edit').click();
  await page.getByTestId('apm-slo-delete').click();
  await expect(page.getByTestId(`apm-slo-row-${NAME}`)).toHaveCount(0);
});

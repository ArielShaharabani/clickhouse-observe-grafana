import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// APM service map (feature 10): Grafana's Node graph on the service graph edges, focus + hops in the
// URL. Needs the APM lab datasource and the shared APM data views (see apm-container.sh).

const APP = '/a/poortuna-clickhouse-observe-app';
test.skip(!process.env.APM_LAB, 'needs the OpenTelemetry lab (APM_LAB=1)');

const MAP = `${APP}/apm/service-map?ds=shared_apm_traces&from=now-1h&to=now`;

test('draws the whole map and its source note', async ({ page }) => {
  await page.goto(MAP);
  await expect(page.getByTestId('apm-map')).toBeVisible();
  await expect(page.getByText(/services and dependencies,/)).toBeVisible();
  await expect(page.locator('[data-testid="apm-map"] svg').first()).toBeVisible();
});

test('focus narrows the map to a service and its neighbours', async ({ page }) => {
  await page.goto(`${MAP}&focus=checkout&hops=1`);
  await expect(page.getByText(/services and dependencies,/)).toBeVisible();
  await expect(page.getByLabel('Hops')).toHaveValue('1');
  await page.getByRole('button', { name: 'Show whole map' }).click();
  await expect(page).not.toHaveURL(/focus=/);
});

test('an unknown focus shows the empty state', async ({ page }) => {
  await page.goto(`${MAP}&focus=no-such-service`);
  await expect(page.getByTestId('apm-map-empty')).toContainText('No service named');
});

import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';

// APM Storage explorer: summary cards plus the per-table and per-service tables, opened from the
// header menu. Needs the APM lab datasource and the shared APM data views, and a ClickHouse user
// that can read system tables.

const APP = '/a/poortuna-clickhouse-observe-app';
test.skip(!process.env.APM_LAB, 'needs the OpenTelemetry lab (APM_LAB=1)');

test('opens from the header menu and shows the cards and both tables', async ({ page }) => {
  await page.goto(`${APP}/apm/services?ds=shared_apm_traces&from=now-1h&to=now`);
  await page.getByTestId('apm-header-menu').click();
  await page.getByTestId('apm-header-storage').click();
  await expect(page).toHaveURL(/\/apm\/storage-explorer/);
  await expect(page.getByTestId('apm-storage')).toBeVisible();
  for (const id of ['total', 'ratio', 'daily', 'retention', 'per-day']) {
    await expect(page.getByTestId(`apm-storage-${id}`)).toBeVisible();
  }
  await expect(page.getByRole('columnheader', { name: 'Table' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'otel_traces', exact: true })).toBeVisible();
  await expect(page.getByTestId('apm-storage-services')).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Estimated size' })).toBeVisible();
});

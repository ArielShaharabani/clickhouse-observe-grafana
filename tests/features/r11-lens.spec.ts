import { expect } from '@grafana/plugin-e2e';
import { test } from '../fixtures';
import { VisualizePage } from '../pages/VisualizePage';

// R11 item 8: Save in Visualize does not wait for every field to load (docs/spec/20-lens.md).

test('Save is enabled while Map key / JSON path discovery is still running', async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  // Hold the Map key sample and the JSON path queries: the slow, non-essential part of discovery.
  await page.route('**/api/ds/query*', async (route) => {
    const body = route.request().postData() ?? '';
    if (/\.keys AS ks|distinctJSONPaths/.test(body)) {
      await held;
    }
    await route.continue();
  });
  const viz = new VisualizePage(page);
  await viz.open({ q: 'ServiceName:payments' });
  await viz.addField('Records');
  await expect(viz.chart).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  release();
});

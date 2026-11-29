/**
 * "Edit panel in Visualize" in Grafana's command palette (Ctrl+K). Grafana drops plugin items from
 * the panel menu while a dashboard is in edit mode (its panel menu code checks `isEditing`); the
 * command palette has no such rule. From a dashboard page this opens the panel being edited
 * (`editPanel` / `viewPanel` in the URL) or, when none is, Visualize's "Open panel" picker on that
 * dashboard. Visualize reads the saved dashboard, so unsaved edits are not included.
 */
import { PLUGIN_BASE_URL } from '../constants';
import { IMPORT_PARAM, isDashboardUid, isTimeParam } from './panelSource';

/** Visualize URL parameter: open the "Open panel" picker on this dashboard. */
export const OPEN_PANEL_PARAM = 'openPanel';

export function paletteVisualizePath(href: string, now = Date.now()): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return `${PLUGIN_BASE_URL}/visualize`;
  }
  const m = /\/d\/([^/?#]+)/.exec(url.pathname);
  const uid = m ? decodeURIComponent(m[1]) : '';
  if (!isDashboardUid(uid)) {
    return `${PLUGIN_BASE_URL}/visualize?${OPEN_PANEL_PARAM}=`;
  }
  const sp = new URLSearchParams();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const time = isTimeParam(from) && isTimeParam(to);
  // `panel-3` (scenes keys) or `3`.
  const raw = url.searchParams.get('editPanel') ?? url.searchParams.get('viewPanel') ?? '';
  const panel = /^(?:panel-)?(\d{1,10})$/.exec(raw)?.[1];
  if (panel) {
    sp.set('dash', uid);
    sp.set('panel', panel);
    sp.set(IMPORT_PARAM, now.toString(36));
  } else {
    sp.set(OPEN_PANEL_PARAM, uid);
  }
  if (time) {
    sp.set('from', from!);
    sp.set('to', to!);
    if (panel) {
      sp.set('dfrom', from!);
      sp.set('dto', to!);
    }
  }
  return `${PLUGIN_BASE_URL}/visualize?${sp.toString()}`;
}

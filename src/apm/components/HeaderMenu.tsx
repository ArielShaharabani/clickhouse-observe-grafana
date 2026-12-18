/**
 * Header kebab of the global APM pages (APM-GLOBAL-02): Settings, which opens the plugin's
 * Configuration page where the APM data views and options live, and Storage explorer (built from
 * ClickHouse system tables, decision P6).
 */
import React from 'react';
import { locationService } from '@grafana/runtime';
import { prefixRoute } from '../../utils/utils.routing';
import { APM_ROUTE } from '../constants';
import { Dropdown, IconButton, Menu } from '@grafana/ui';

const SETTINGS_PATH = '/plugins/poortuna-clickhouse-observe-app';
const STORAGE_PATH = `${APM_ROUTE}/storage-explorer`;

export function HeaderMenu() {
  const menu = (
    <Menu>
      <Menu.Item
        label="Settings"
        icon="cog"
        onClick={() => locationService.push(SETTINGS_PATH)}
        data-testid="apm-header-settings"
      />
      <Menu.Item
        label="Storage explorer"
        icon="database"
        onClick={() => locationService.push({ pathname: prefixRoute(STORAGE_PATH), search: locationService.getLocation().search })}
        data-testid="apm-header-storage"
      />
    </Menu>
  );
  return (
    <Dropdown overlay={menu} placement="bottom-end">
      <IconButton name="ellipsis-v" aria-label="More actions" data-testid="apm-header-menu" />
    </Dropdown>
  );
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import { SETTINGS_MENU_ITEM_ID } from '../../app_root/apm_app_menu/settings_menu_item';

/**
 * Reduces the global APM app menu to the actions that are useful without APM data:
 * Settings (moved out of the "More" overflow) and the primary Add data action.
 */
export function getNoDataAppMenuConfig(globalMenu?: AppMenuConfig): AppMenuConfig | undefined {
  if (!globalMenu) {
    return undefined;
  }

  return {
    primaryActionItem: globalMenu.primaryActionItem,
    items: globalMenu.items
      ?.filter(({ id }) => id === SETTINGS_MENU_ITEM_ID)
      .map((item) => ({ ...item, overflow: false, isDestructive: undefined })),
  };
}

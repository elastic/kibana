/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import { getSettingsMenuItem } from '../../app_root/apm_app_menu/settings_menu_item';
import { getNoDataAppMenuConfig } from './get_no_data_app_menu_config';

describe('getNoDataAppMenuConfig', () => {
  const globalMenu: AppMenuConfig = {
    items: [
      { id: 'alerts', label: 'Alerts', href: '/alerts', iconType: 'bell', order: 0 },
      getSettingsMenuItem({ href: '/settings', order: 1 }),
    ],
    primaryActionItem: {
      id: 'addData',
      label: 'Add data',
      href: '/add-data',
      iconType: 'plusCircle',
    },
  };

  it('returns undefined when there is no global menu', () => {
    expect(getNoDataAppMenuConfig(undefined)).toBeUndefined();
  });

  it('keeps the Add data primary action and only the Settings item', () => {
    const menu = getNoDataAppMenuConfig(globalMenu);

    expect(menu?.primaryActionItem).toBe(globalMenu.primaryActionItem);
    expect(menu?.items).toEqual([expect.objectContaining({ id: 'settings', href: '/settings' })]);
  });

  it('moves Settings out of the overflow menu', () => {
    expect(getNoDataAppMenuConfig(globalMenu)?.items?.[0].overflow).toBe(false);
  });
});

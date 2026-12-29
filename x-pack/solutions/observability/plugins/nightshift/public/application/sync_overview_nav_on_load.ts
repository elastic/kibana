/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { OBSERVABILITY_NIGHTSHIFT_SET_UP } from '@kbn/management-settings-ids';
import {
  hideOverviewNavItem,
  restoreOverviewNavItem,
} from '../data/overview_nav/hide_overview_nav_item';
import type { NightshiftStartDependencies } from '../types';

/**
 * The page-load trigger: hides Overview for users of a space where Nightshift was set up since
 * their last visit, and puts it back where Nightshift was removed. Whether it is set up comes
 * with the page, in a setting the server keeps current, so this makes no request.
 */
export const syncOverviewNavOnLoad = async ({
  coreStart,
  pluginsStart,
  isServerless,
}: {
  coreStart: CoreStart;
  pluginsStart: NightshiftStartDependencies;
  isServerless: boolean;
}): Promise<void> => {
  const { uiSettings } = coreStart;
  // Not declared where nightshift_investigations, which registers it, is disabled: unknown, so
  // neither hide nor restore.
  if (!uiSettings.isDeclared(OBSERVABILITY_NIGHTSHIFT_SET_UP)) return;

  if (uiSettings.get<boolean>(OBSERVABILITY_NIGHTSHIFT_SET_UP, false)) {
    await hideOverviewNavItem({
      coreStart,
      pluginsStart,
      isServerless,
      isNightshiftSetUp: async () => true,
    });
  } else {
    await restoreOverviewNavItem({ pluginsStart, isServerless });
  }
};

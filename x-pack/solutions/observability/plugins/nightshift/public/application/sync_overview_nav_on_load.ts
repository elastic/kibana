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
} from '../data/overview_nav/overview_nav_item';
import type { NightshiftStartDependencies } from '../types';

/**
 * The page-load trigger: hides Overview for users of a space where Nightshift was set up since
 * their last visit, and puts it back once Nightshift can't be used there: removed, unavailable
 * (license, tier, feature flag), or nightshift_investigations, which registers the setting,
 * disabled. Whether it is set up comes with the page, in a setting the server keeps current, so
 * this makes no request.
 */
export const syncOverviewNavOnLoad = async ({
  coreStart,
  pluginsStart,
  isServerless,
  isNightshiftAvailable,
}: {
  coreStart: CoreStart;
  pluginsStart: NightshiftStartDependencies;
  isServerless: boolean;
  isNightshiftAvailable: boolean;
}): Promise<void> => {
  const { uiSettings } = coreStart;
  const isSetUp =
    isNightshiftAvailable &&
    uiSettings.isDeclared(OBSERVABILITY_NIGHTSHIFT_SET_UP) &&
    uiSettings.get<boolean>(OBSERVABILITY_NIGHTSHIFT_SET_UP, false);

  if (isSetUp) {
    await hideOverviewNavItem({ coreStart, pluginsStart, isServerless });
  } else {
    await restoreOverviewNavItem({ pluginsStart, isServerless });
  }
};

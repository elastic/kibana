/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient } from '@kbn/core/public';
import { OBSERVABILITY_NIGHTSHIFT_SET_UP } from '@kbn/management-settings-ids';
import type { NavigationPublicPluginStart } from '@kbn/navigation-plugin/public';

/**
 * The Observability "Overview" nav item: Serverless gives it an `id`, the stateful solution nav
 * only a `link`, which then serves as its id.
 */
export const getOverviewNavItemId = (isServerless: boolean): string =>
  isServerless ? 'observability_project_nav' : 'observability-overview';

/**
 * Whether this page load should try to move Overview under More: Nightshift is set up in the
 * space, as the server recorded, and it hasn't been tried for this user here. Synchronous and
 * request-free, so pages with nothing to do don't load the code that does it.
 */
export const shouldHideOverviewNavOnLoad = ({
  uiSettings,
  navigation,
  isServerless,
}: {
  uiSettings: IUiSettingsClient;
  navigation: NavigationPublicPluginStart | undefined;
  isServerless: boolean;
}): boolean =>
  navigation !== undefined &&
  // A value left in the space after nightshift_investigations, which registers the setting, was
  // disabled still reaches the page, but as a custom setting.
  uiSettings.isDeclared(OBSERVABILITY_NIGHTSHIFT_SET_UP) &&
  !uiSettings.isCustom(OBSERVABILITY_NIGHTSHIFT_SET_UP) &&
  uiSettings.get<boolean>(OBSERVABILITY_NIGHTSHIFT_SET_UP, false) &&
  !navigation.hasHideItemByDefaultRun(getOverviewNavItemId(isServerless));

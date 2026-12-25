/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import type { LocatorPublic, SharePluginStart } from '@kbn/share-plugin/public';
import { DASHBOARD_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import type { SerializableRecord } from '@kbn/utility-types';

export interface DashboardLinkParams extends SerializableRecord {
  dashboardId: string;
}

/** Returns the dashboard locator when the user can view dashboards. */
export const getDashboardLocator = (
  capabilities: Capabilities,
  share?: SharePluginStart
): LocatorPublic<DashboardLinkParams> | undefined =>
  capabilities.dashboard_v2?.show
    ? share?.url.locators.get<DashboardLinkParams>(DASHBOARD_APP_LOCATOR)
    : undefined;

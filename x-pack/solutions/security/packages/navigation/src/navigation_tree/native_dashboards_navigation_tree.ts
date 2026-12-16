/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NodeDefinition } from '@kbn/core-chrome-browser';
import { SecurityPageName } from '../constants';
import { securityLink } from '../links';

/**
 * The Dashboards node while Security uses the native Kibana Dashboards app: it opens
 * `/app/dashboards` directly, the same way the Discover node opens Discover. The badge tells
 * users about the change.
 */
export const createNativeDashboardsNavigationTree = (): NodeDefinition => ({
  link: 'dashboards',
  icon: 'productDashboard',
  badgeType: 'new',
  getIsActive: ({ pathNameSerialized, prepend }) =>
    pathNameSerialized.startsWith(prepend('/app/dashboards')),
});

/** Data Quality, which moves to the Launchpad while Security uses the native Dashboards app. */
export const createLaunchpadDataQualityNavigationNode = (): NodeDefinition => ({
  id: SecurityPageName.dataQuality,
  link: securityLink(SecurityPageName.dataQuality),
});

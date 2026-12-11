/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NodeDefinition } from '@kbn/core-chrome-browser';
import { SecurityGroupName, SecurityPageName } from '../constants';
import { SecurityLinkGroup } from '../link_groups';
import { securityLink } from '../links';

export const createEntityAnalyticsNavigationTree = (
  isNewNavigationEnabled: boolean = false
): NodeDefinition =>
  isNewNavigationEnabled
    ? {
        id: SecurityGroupName.entityAnalytics,
        title: SecurityLinkGroup[SecurityGroupName.entityAnalytics].title,
        icon: 'chartBarVerticalStack',
        renderAs: 'panelOpener',
        badgeType: 'new',
        children: [
          {
            id: SecurityPageName.entityAnalyticsOverview,
            link: securityLink(SecurityPageName.entityAnalyticsOverview),
          },
          {
            id: SecurityPageName.entityAnalyticsAllEntities,
            link: securityLink(SecurityPageName.entityAnalyticsAllEntities),
          },
          // Kept so links to the legacy home page id still resolve; the route redirects to All entities.
          {
            id: SecurityPageName.entityAnalyticsHomePage,
            link: securityLink(SecurityPageName.entityAnalyticsHomePage),
            sideNavStatus: 'hidden',
          },
        ],
      }
    : {
        id: SecurityPageName.entityAnalyticsHomePage,
        icon: 'chartBarVerticalStack',
        link: securityLink(SecurityPageName.entityAnalyticsHomePage),
        badgeType: 'new',
      };

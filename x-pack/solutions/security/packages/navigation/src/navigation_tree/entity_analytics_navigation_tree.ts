/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootNodePanelOpenerDefinition } from '@kbn/core-chrome-browser';
import { SecurityGroupName, SecurityPageName } from '../constants';
import { SecurityLinkGroup } from '../link_groups';
import { securityLink } from '../links';
import { i18nStrings } from '../i18n_strings';

export const ENTITY_ANALYTICS_SETTINGS_NAV_ID = 'entity_analytics_settings';

/**
 * EA vision prototype. The Security plugin keeps the active prototype version under this key and
 * fires this event on `window` when it changes; whoever builds the tree rebuilds it then.
 */
const PROTOTYPE_VERSION_KEY = 'securitySolution.entityAnalytics.prototypeVersion';
export const ENTITY_ANALYTICS_PROTOTYPE_VERSION_EVENT =
  'securitySolution:entityAnalyticsPrototypeVersionChange';

/** Only v.0 lists Settings in the panel; later versions have it in the pages' header menu. */
const hasSettingsNavItem = (): boolean => {
  try {
    return window.localStorage.getItem(PROTOTYPE_VERSION_KEY) === 'v0';
  } catch {
    return false;
  }
};

/**
 * Entity analytics opens a side panel. Pinned entities are not part of the tree: the Security plugin
 * registers them as a navigation links list against the All entities page.
 */
export const createEntityAnalyticsNavigationTree = (): RootNodePanelOpenerDefinition => ({
  id: SecurityGroupName.entityAnalytics,
  title: SecurityLinkGroup[SecurityGroupName.entityAnalytics].title,
  icon: 'chartBarVerticalStack',
  renderAs: 'panelOpener',
  badgeType: 'new',
  children: [
    {
      id: 'entity_analytics_views',
      breadcrumbStatus: 'hidden',
      children: [
        {
          id: SecurityPageName.entityAnalyticsOverview,
          link: securityLink(SecurityPageName.entityAnalyticsOverview),
        },
        {
          id: SecurityPageName.entityAnalyticsRiskLandscape,
          link: securityLink(SecurityPageName.entityAnalyticsRiskLandscape),
        },
        {
          id: SecurityPageName.entityAnalyticsHomePage,
          link: securityLink(SecurityPageName.entityAnalyticsHomePage),
        },
      ],
    },
    ...(hasSettingsNavItem()
      ? [
          {
            id: 'entity_analytics_footer',
            breadcrumbStatus: 'hidden' as const,
            panelPlacement: 'footer' as const,
            children: [
              {
                id: ENTITY_ANALYTICS_SETTINGS_NAV_ID,
                title: i18nStrings.entityAnalytics.settings,
                icon: 'gear',
                link: securityLink(SecurityPageName.entityAnalyticsManagement),
              },
            ],
          },
        ]
      : []),
  ],
});

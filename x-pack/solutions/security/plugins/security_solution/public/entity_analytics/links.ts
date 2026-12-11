/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  SecurityPageName,
  SECURITY_FEATURE_ID,
  ENTITY_ANALYTICS_HOME_PAGE_PATH,
  ENTITY_ANALYTICS_LANDING_PATH,
  ENTITY_ANALYTICS_OVERVIEW_PATH,
  ENTITY_ANALYTICS_ALL_ENTITIES_PATH,
} from '../../common/constants';
import type { LinkItem } from '../common/links/types';
import { ENTITY_ANALYTICS } from '../app/translations';
import { ALL_ENTITIES_PAGE_TITLE, OVERVIEW_PAGE_TITLE } from './pages/translations';

const commonLinkProps: Pick<
  LinkItem,
  'hideTimeline' | 'skipUrlState' | 'capabilities' | 'licenseType'
> = {
  hideTimeline: false,
  skipUrlState: false,
  capabilities: [`${SECURITY_FEATURE_ID}.entity-analytics`],
  licenseType: 'platinum',
};

const topLevelLinkProps: Pick<LinkItem, 'title' | 'globalNavPosition' | 'globalSearchKeywords'> = {
  title: ENTITY_ANALYTICS,
  globalNavPosition: 7,
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.entityAnalytics.landing', {
      defaultMessage: 'Entity analytics',
    }),
  ],
};

export const entityAnalyticsLinks: LinkItem = {
  ...commonLinkProps,
  ...topLevelLinkProps,
  id: SecurityPageName.entityAnalyticsHomePage,
  path: ENTITY_ANALYTICS_HOME_PAGE_PATH,
};

export const reimagineEntityAnalyticsLinks: LinkItem = {
  ...commonLinkProps,
  ...topLevelLinkProps,
  id: SecurityPageName.entityAnalyticsLanding,
  path: ENTITY_ANALYTICS_LANDING_PATH,
  links: [
    {
      ...commonLinkProps,
      id: SecurityPageName.entityAnalyticsOverview,
      title: OVERVIEW_PAGE_TITLE,
      path: ENTITY_ANALYTICS_OVERVIEW_PATH,
    },
    {
      ...commonLinkProps,
      id: SecurityPageName.entityAnalyticsAllEntities,
      title: ALL_ENTITIES_PAGE_TITLE,
      path: ENTITY_ANALYTICS_ALL_ENTITIES_PATH,
    },
    // Stays registered, hidden from navigation, so existing links to the home page keep working.
    {
      ...commonLinkProps,
      id: SecurityPageName.entityAnalyticsHomePage,
      title: ALL_ENTITIES_PAGE_TITLE,
      path: ENTITY_ANALYTICS_HOME_PAGE_PATH,
      sideNavDisabled: true,
      globalSearchDisabled: true,
    },
  ],
};

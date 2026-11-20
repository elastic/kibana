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
  ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH,
} from '../../common/constants';
import type { LinkItem } from '../common/links/types';
import { ENTITY_ANALYTICS } from '../app/translations';
import {
  ALL_ENTITIES_PAGE_TITLE,
  OVERVIEW_PAGE_TITLE,
  RISK_LANDSCAPE_PAGE_TITLE,
} from './pages/translations';

const capabilities = [`${SECURITY_FEATURE_ID}.entity-analytics`];

export const entityAnalyticsLinks: LinkItem = {
  id: SecurityPageName.entityAnalyticsLanding,
  title: ENTITY_ANALYTICS,
  path: ENTITY_ANALYTICS_LANDING_PATH,
  globalNavPosition: 7,
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.entityAnalytics.landing', {
      defaultMessage: 'Entity analytics',
    }),
  ],
  hideTimeline: false,
  skipUrlState: false,
  capabilities,
  licenseType: 'platinum',
  links: [
    {
      id: SecurityPageName.entityAnalyticsOverview,
      title: OVERVIEW_PAGE_TITLE,
      path: ENTITY_ANALYTICS_OVERVIEW_PATH,
      hideTimeline: false,
      skipUrlState: false,
      capabilities,
      licenseType: 'platinum',
    },
    {
      id: SecurityPageName.entityAnalyticsRiskLandscape,
      title: RISK_LANDSCAPE_PAGE_TITLE,
      path: ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH,
      hideTimeline: false,
      skipUrlState: false,
      capabilities,
      licenseType: 'platinum',
    },
    {
      id: SecurityPageName.entityAnalyticsHomePage,
      title: ALL_ENTITIES_PAGE_TITLE,
      path: ENTITY_ANALYTICS_HOME_PAGE_PATH,
      hideTimeline: false,
      skipUrlState: false,
      capabilities,
      licenseType: 'platinum',
    },
  ],
};

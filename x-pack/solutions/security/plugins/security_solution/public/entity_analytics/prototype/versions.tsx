/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EntityAnalyticsOverviewPage } from '../pages/entity_analytics_overview_page';
import { EntityAnalyticsRiskLandscapePage } from '../pages/entity_analytics_risk_landscape_page';
import { EntityAnalyticsNewHomePage } from '../pages/entity_analytics_new_home_page';
import { EntityAnalyticsManagementPage } from '../pages/entity_analytics_management_page';
import { EntityAnalyticsOverviewPageV1 } from './v1/overview_page';
import { EntityAnalyticsRiskLandscapePageV1 } from './v1/risk_landscape_page';
import { EntityAnalyticsAllEntitiesPageV1 } from './v1/all_entities_page';
import { useActivePrototypeVersion, type PrototypeVersion } from './active_version';

/** The pages behind the Entity analytics secondary navigation, as one prototype version draws them. */
export interface EntityAnalyticsPrototypePages {
  overview: React.ComponentType;
  riskLandscape: React.ComponentType;
  allEntities: React.ComponentType;
  settings: React.ComponentType;
}

export const PROTOTYPE_PAGES: Record<PrototypeVersion, EntityAnalyticsPrototypePages> = {
  v0: {
    overview: EntityAnalyticsOverviewPage,
    riskLandscape: EntityAnalyticsRiskLandscapePage,
    allEntities: EntityAnalyticsNewHomePage,
    settings: EntityAnalyticsManagementPage,
  },
  // v.1 reworks the Overview, the Risk landscape's spotlight and details of All entities.
  v1: {
    overview: EntityAnalyticsOverviewPageV1,
    riskLandscape: EntityAnalyticsRiskLandscapePageV1,
    allEntities: EntityAnalyticsAllEntitiesPageV1,
    settings: EntityAnalyticsManagementPage,
  },
};

/** Renders the active version's page; switching versions remounts it. */
export const PrototypePage: React.FC<{ page: keyof EntityAnalyticsPrototypePages }> = ({
  page,
}) => {
  const [version] = useActivePrototypeVersion();
  const Page = PROTOTYPE_PAGES[version][page];
  return <Page key={version} />;
};

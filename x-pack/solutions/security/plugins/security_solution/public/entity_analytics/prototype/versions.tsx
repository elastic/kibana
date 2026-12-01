/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiEmptyPrompt, EuiLoadingLogo } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { EntityAnalyticsOverviewPage } from '../pages/entity_analytics_overview_page';
import { EntityAnalyticsRiskLandscapePage } from '../pages/entity_analytics_risk_landscape_page';
import { EntityAnalyticsNewHomePage } from '../pages/entity_analytics_new_home_page';
import { EntityAnalyticsManagementPage } from '../pages/entity_analytics_management_page';
import { EntityAnalyticsOverviewPageV1 } from './v1/overview_page';
import { EntityAnalyticsRiskLandscapePageV1 } from './v1/risk_landscape_page';
import { EntityAnalyticsAllEntitiesPageV1 } from './v1/all_entities_page';
import { useActivePrototypeVersion, type PrototypeVersion } from './active_version';
import { useIsMockDataReady } from './mock_data';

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

/**
 * The mock data loads by itself on the first visit of a fresh deployment, and again from the
 * prototype settings menu; the pages wait for it.
 */
const MockDataLoadingPrompt: React.FC = () => (
  <EuiEmptyPrompt
    icon={<EuiLoadingLogo logo="logoSecurity" size="xl" />}
    title={
      <h2>
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.prototypeMockData.loadingTitle"
          defaultMessage="Loading prototype data"
        />
      </h2>
    }
    body={
      <p>
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.prototypeMockData.loadingBody"
          defaultMessage="Setting up the entities, alerts and risk scores of the prototype. This takes up to a minute."
        />
      </p>
    }
    data-test-subj="eaPrototypeMockDataLoading"
  />
);

/** Renders the active version's page; switching versions remounts it. */
export const PrototypePage: React.FC<{ page: keyof EntityAnalyticsPrototypePages }> = ({
  page,
}) => {
  const [version] = useActivePrototypeVersion();
  const isMockDataReady = useIsMockDataReady();
  const Page = PROTOTYPE_PAGES[version][page];
  // The settings need no data, and work while it loads.
  if (!isMockDataReady && page !== 'settings') return <MockDataLoadingPrompt />;
  return <Page key={version} />;
};

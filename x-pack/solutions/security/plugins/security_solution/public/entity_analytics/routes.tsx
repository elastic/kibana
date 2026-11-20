/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { Route, Routes } from '@kbn/shared-ux-router';
import { Redirect } from 'react-router-dom';
import { NotFoundPage } from '../app/404';
import { withSecurityRoutePageWrapper } from '../common/components/security_route_page_wrapper';
import {
  ENTITY_ANALYTICS_ASSET_CRITICALITY_PATH,
  ENTITY_ANALYTICS_ENTITY_STORE_MANAGEMENT_PATH,
  ENTITY_ANALYTICS_MANAGEMENT_PATH,
  ENTITY_ANALYTICS_PRIVILEGED_USER_MONITORING_PATH,
  ENTITY_ANALYTICS_HOME_PAGE_PATH,
  ENTITY_ANALYTICS_LANDING_PATH,
  ENTITY_ANALYTICS_OVERVIEW_PATH,
  ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH,
  SecurityPageName,
  USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG,
} from '../../common/constants';
import { EntityAnalyticsOverviewPage } from './pages/entity_analytics_overview_page';
import { EntityAnalyticsRiskLandscapePage } from './pages/entity_analytics_risk_landscape_page';
import { EntityAnalyticsManagementPage } from './pages/entity_analytics_management_page';
import { PluginTemplateWrapper } from '../common/components/plugin_template_wrapper';
import { EntityAnalyticsPrivilegedUserMonitoringPage } from './pages/entity_analytics_privileged_user_monitoring_page';
import { EntityAnalyticsHomePage } from './pages/entity_analytics_home_page';
import { EntityAnalyticsNewHomePage } from './pages/entity_analytics_new_home_page';
import { useIsExperimentalFeatureEnabled } from '../common/hooks/use_experimental_features';
import { useKibana } from '../common/lib/kibana';

// ---- Management routes ----
const EntityAnalyticsManagementWrapper = () => (
  <PluginTemplateWrapper>
    <EntityAnalyticsManagementPage />
  </PluginTemplateWrapper>
);

const EntityAnalyticsManagementContainer: React.FC = React.memo(() => {
  return (
    <Routes>
      <Route
        path={`${ENTITY_ANALYTICS_MANAGEMENT_PATH}/:tab?`}
        component={EntityAnalyticsManagementWrapper}
      />
      <Route component={NotFoundPage} />
    </Routes>
  );
});
EntityAnalyticsManagementContainer.displayName = 'EntityAnalyticsManagementContainer';

// ---- Asset criticality redirect route ----
const EntityAnalyticsAssetClassificationContainer: React.FC = React.memo(() => {
  return (
    <Routes>
      <Route
        path={ENTITY_ANALYTICS_ASSET_CRITICALITY_PATH}
        exact
        render={({ location }) => (
          <Redirect
            to={{
              ...location,
              pathname: `${ENTITY_ANALYTICS_MANAGEMENT_PATH}/asset_criticality`,
              search: location.search,
            }}
          />
        )}
      />
      <Route component={NotFoundPage} />
    </Routes>
  );
});

EntityAnalyticsAssetClassificationContainer.displayName =
  'EntityAnalyticsAssetClassificationContainer';

// ---- Entity store redirect route ----
const EntityAnalyticsEntityStoreRedirectContainer: React.FC = React.memo(() => {
  return (
    <Routes>
      <Route
        path={ENTITY_ANALYTICS_ENTITY_STORE_MANAGEMENT_PATH}
        exact
        render={({ location }) => (
          <Redirect
            to={{
              ...location,
              pathname: `${ENTITY_ANALYTICS_MANAGEMENT_PATH}/status`,
              search: location.search,
            }}
          />
        )}
      />
      <Route component={NotFoundPage} />
    </Routes>
  );
});

EntityAnalyticsEntityStoreRedirectContainer.displayName =
  'EntityAnalyticsEntityStoreRedirectContainer';

// ---- Privileged user monitoring routes ----
const EntityAnalyticsPrivilegedUserMonitoringWrapper = () => (
  <PluginTemplateWrapper>
    <EntityAnalyticsPrivilegedUserMonitoringPage />
  </PluginTemplateWrapper>
);

const EntityAnalyticsPrivilegedUserMonitoringContainer: React.FC = React.memo(() => {
  const isEntityStoreV2Enabled = useIsExperimentalFeatureEnabled('entityAnalyticsEntityStoreV2');

  return (
    <Routes>
      <Route
        path={ENTITY_ANALYTICS_PRIVILEGED_USER_MONITORING_PATH}
        exact
        render={({ location }) =>
          isEntityStoreV2Enabled ? (
            <Redirect
              to={{
                ...location,
                pathname: ENTITY_ANALYTICS_MANAGEMENT_PATH,
                search: location.search,
              }}
            />
          ) : (
            <EntityAnalyticsPrivilegedUserMonitoringWrapper />
          )
        }
      />
      <Route component={NotFoundPage} />
    </Routes>
  );
});

EntityAnalyticsPrivilegedUserMonitoringContainer.displayName =
  'EntityAnalyticsPrivilegedUserMonitoringContainer';

// ---- Entity analytics home page routes ----
const EntityAnalyticsHomePageContainer: React.FC = React.memo(() => {
  const { featureFlags } = useKibana().services;
  const isNewHomePageEnabled = featureFlags.useBooleanValue(
    USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG,
    true
  );

  const PageComponent = isNewHomePageEnabled ? EntityAnalyticsNewHomePage : EntityAnalyticsHomePage;

  return (
    <Routes>
      <Route
        path={ENTITY_ANALYTICS_HOME_PAGE_PATH}
        exact
        render={() => (
          <PluginTemplateWrapper paddingSize={isNewHomePageEnabled ? 'none' : undefined}>
            <PageComponent />
          </PluginTemplateWrapper>
        )}
      />
      <Route component={NotFoundPage} />
    </Routes>
  );
});

EntityAnalyticsHomePageContainer.displayName = 'EntityAnalyticsHomePageContainer';

// ---- Overview and Risk landscape routes ----
const EntityAnalyticsOverviewContainer: React.FC = React.memo(() => (
  <Routes>
    <Route
      path={ENTITY_ANALYTICS_OVERVIEW_PATH}
      exact
      render={() => (
        <PluginTemplateWrapper paddingSize="none">
          <EntityAnalyticsOverviewPage />
        </PluginTemplateWrapper>
      )}
    />
    <Route component={NotFoundPage} />
  </Routes>
));

EntityAnalyticsOverviewContainer.displayName = 'EntityAnalyticsOverviewContainer';

const EntityAnalyticsRiskLandscapeContainer: React.FC = React.memo(() => (
  <Routes>
    <Route
      path={ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH}
      exact
      render={() => (
        <PluginTemplateWrapper paddingSize="none">
          <EntityAnalyticsRiskLandscapePage />
        </PluginTemplateWrapper>
      )}
    />
    <Route component={NotFoundPage} />
  </Routes>
));

EntityAnalyticsRiskLandscapeContainer.displayName = 'EntityAnalyticsRiskLandscapeContainer';

const RedirectToEntityAnalyticsOverview: React.FC = () => (
  <Redirect to={ENTITY_ANALYTICS_OVERVIEW_PATH} />
);

// ---- Route definitions ----
export const routes = [
  {
    path: ENTITY_ANALYTICS_MANAGEMENT_PATH,
    component: withSecurityRoutePageWrapper(
      EntityAnalyticsManagementContainer,
      SecurityPageName.entityAnalyticsManagement
    ),
  },
  {
    path: ENTITY_ANALYTICS_ASSET_CRITICALITY_PATH,
    component: EntityAnalyticsAssetClassificationContainer,
  },
  {
    path: ENTITY_ANALYTICS_ENTITY_STORE_MANAGEMENT_PATH,
    component: EntityAnalyticsEntityStoreRedirectContainer,
  },
  {
    path: ENTITY_ANALYTICS_PRIVILEGED_USER_MONITORING_PATH,
    component: withSecurityRoutePageWrapper(
      EntityAnalyticsPrivilegedUserMonitoringContainer,
      SecurityPageName.entityAnalyticsPrivilegedUserMonitoring
    ),
  },
  {
    path: ENTITY_ANALYTICS_HOME_PAGE_PATH,
    component: withSecurityRoutePageWrapper(
      EntityAnalyticsHomePageContainer,
      SecurityPageName.entityAnalyticsHomePage
    ),
  },
  {
    path: ENTITY_ANALYTICS_LANDING_PATH,
    component: RedirectToEntityAnalyticsOverview,
  },
  {
    path: ENTITY_ANALYTICS_OVERVIEW_PATH,
    component: withSecurityRoutePageWrapper(
      EntityAnalyticsOverviewContainer,
      SecurityPageName.entityAnalyticsOverview
    ),
  },
  {
    path: ENTITY_ANALYTICS_RISK_LANDSCAPE_PATH,
    component: withSecurityRoutePageWrapper(
      EntityAnalyticsRiskLandscapeContainer,
      SecurityPageName.entityAnalyticsRiskLandscape
    ),
  },
];

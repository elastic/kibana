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
import {
  SecurityRoutePageWrapper,
  withSecurityRoutePageWrapper,
} from '../common/components/security_route_page_wrapper';
import {
  ENTITY_ANALYTICS_ASSET_CRITICALITY_PATH,
  ENTITY_ANALYTICS_ENTITY_STORE_MANAGEMENT_PATH,
  ENTITY_ANALYTICS_MANAGEMENT_PATH,
  ENTITY_ANALYTICS_PRIVILEGED_USER_MONITORING_PATH,
  ENTITY_ANALYTICS_HOME_PAGE_PATH,
  ENTITY_ANALYTICS_LANDING_PATH,
  ENTITY_ANALYTICS_OVERVIEW_PATH,
  ENTITY_ANALYTICS_ALL_ENTITIES_PATH,
  ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG,
  SecurityPageName,
  USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG,
} from '../../common/constants';
import { EntityAnalyticsManagementPage } from './pages/entity_analytics_management_page';
import { PluginTemplateWrapper } from '../common/components/plugin_template_wrapper';
import { EntityAnalyticsHomePage } from './pages/entity_analytics_home_page';
import { EntityAnalyticsNewHomePage } from './pages/entity_analytics_new_home_page';
import { EntityAnalyticsOverviewPage } from './pages/entity_analytics_overview_page';
import { ALL_ENTITIES_PAGE_TITLE, HOME_PAGE_TITLE } from './pages/translations';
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

// ---- Privileged user monitoring redirect route ----
const EntityAnalyticsPrivilegedUserMonitoringContainer: React.FC = React.memo(() => {
  const isWatchlistsEnabled = useIsExperimentalFeatureEnabled('entityAnalyticsWatchlistEnabled');
  // The Watchlists tab only renders when the flag is on, so fall back to the management landing page.
  const redirectPathname = isWatchlistsEnabled
    ? `${ENTITY_ANALYTICS_MANAGEMENT_PATH}/watchlists`
    : ENTITY_ANALYTICS_MANAGEMENT_PATH;

  return (
    <Routes>
      <Route
        path={ENTITY_ANALYTICS_PRIVILEGED_USER_MONITORING_PATH}
        exact
        render={({ location }) => (
          <Redirect
            to={{
              ...location,
              pathname: redirectPathname,
              search: location.search,
            }}
          />
        )}
      />
      <Route component={NotFoundPage} />
    </Routes>
  );
});

EntityAnalyticsPrivilegedUserMonitoringContainer.displayName =
  'EntityAnalyticsPrivilegedUserMonitoringContainer';

// ---- Entity analytics home page routes ----
interface HomePageContainerProps {
  path: string;
  pageName: SecurityPageName;
  title: string;
}

const EntityAnalyticsHomePageContainer: React.FC<HomePageContainerProps> = React.memo(
  ({ path, pageName, title }) => {
    const { featureFlags } = useKibana().services;
    const isNewHomePageEnabled = featureFlags.useBooleanValue(
      USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG,
      true
    );

    return (
      <Routes>
        <Route
          path={path}
          exact
          render={() => (
            <PluginTemplateWrapper paddingSize={isNewHomePageEnabled ? 'none' : undefined}>
              {isNewHomePageEnabled ? (
                <EntityAnalyticsNewHomePage pageName={pageName} title={title} />
              ) : (
                <EntityAnalyticsHomePage />
              )}
            </PluginTemplateWrapper>
          )}
        />
        <Route component={NotFoundPage} />
      </Routes>
    );
  }
);

EntityAnalyticsHomePageContainer.displayName = 'EntityAnalyticsHomePageContainer';

// With the reimagine navigation, the home page is replaced by All entities.
const HomeRouteContainer: React.FC = () => {
  const { featureFlags } = useKibana().services;
  const isReimagineNavigationEnabled = featureFlags.useBooleanValue(
    ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG,
    false
  );

  return isReimagineNavigationEnabled ? (
    <Route
      render={({ location }) => (
        <Redirect to={{ ...location, pathname: ENTITY_ANALYTICS_ALL_ENTITIES_PATH }} />
      )}
    />
  ) : (
    <EntityAnalyticsHomePageContainer
      path={ENTITY_ANALYTICS_HOME_PAGE_PATH}
      pageName={SecurityPageName.entityAnalyticsHomePage}
      title={HOME_PAGE_TITLE}
    />
  );
};

// The All entities page of the new navigation is a copy of the home page under its own route.
const AllEntitiesRouteContainer: React.FC = () => (
  <EntityAnalyticsHomePageContainer
    path={ENTITY_ANALYTICS_ALL_ENTITIES_PATH}
    pageName={SecurityPageName.entityAnalyticsAllEntities}
    title={ALL_ENTITIES_PAGE_TITLE}
  />
);

// The landing page and the overview only exist in the new navigation.
// Without it they fall back to the home page.
const EntityAnalyticsLandingContainer: React.FC = () => {
  const { featureFlags } = useKibana().services;
  const isEntityAnalyticsReimagineNavigationEnabled = featureFlags.useBooleanValue(
    ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG,
    false
  );
  return (
    <Redirect
      to={
        isEntityAnalyticsReimagineNavigationEnabled
          ? ENTITY_ANALYTICS_OVERVIEW_PATH
          : ENTITY_ANALYTICS_HOME_PAGE_PATH
      }
    />
  );
};

const EntityAnalyticsOverviewContainer: React.FC = () => {
  const { featureFlags } = useKibana().services;
  const isEntityAnalyticsReimagineNavigationEnabled = featureFlags.useBooleanValue(
    ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG,
    false
  );

  if (!isEntityAnalyticsReimagineNavigationEnabled) {
    return <Redirect to={ENTITY_ANALYTICS_HOME_PAGE_PATH} />;
  }

  return (
    <SecurityRoutePageWrapper pageName={SecurityPageName.entityAnalyticsOverview}>
      <PluginTemplateWrapper paddingSize="none">
        <EntityAnalyticsOverviewPage />
      </PluginTemplateWrapper>
    </SecurityRoutePageWrapper>
  );
};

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
    component: EntityAnalyticsPrivilegedUserMonitoringContainer,
  },
  {
    path: ENTITY_ANALYTICS_HOME_PAGE_PATH,
    component: withSecurityRoutePageWrapper(
      HomeRouteContainer,
      SecurityPageName.entityAnalyticsHomePage
    ),
  },
  {
    path: ENTITY_ANALYTICS_ALL_ENTITIES_PATH,
    component: withSecurityRoutePageWrapper(
      AllEntitiesRouteContainer,
      SecurityPageName.entityAnalyticsAllEntities
    ),
  },
  {
    path: ENTITY_ANALYTICS_LANDING_PATH,
    component: EntityAnalyticsLandingContainer,
  },
  {
    path: ENTITY_ANALYTICS_OVERVIEW_PATH,
    component: EntityAnalyticsOverviewContainer,
  },
];

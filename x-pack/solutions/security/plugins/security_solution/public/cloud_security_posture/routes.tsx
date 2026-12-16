/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Redirect } from 'react-router-dom';
import { Route, Routes } from '@kbn/shared-ux-router';
import { CLOUD_SECURITY_POSTURE_BASE_PATH } from '@kbn/cloud-security-posture-common';
import { findingsNavigation } from '@kbn/cloud-security-posture';
import {
  type CspSecuritySolutionContext,
  type CloudSecurityPosturePageId,
} from '@kbn/cloud-security-posture-plugin/public';
import { SecurityPageName } from '../app/types';
import type { SecuritySubPluginRoutes } from '../app/types';
import { useKibana } from '../common/lib/kibana';
import { SpyRoute } from '../common/utils/route/spy_routes';
import { FiltersGlobal } from '../common/components/filters_global';
import { PluginTemplateWrapper } from '../common/components/plugin_template_wrapper';
import { withSecurityRoutePageWrapper } from '../common/components/security_route_page_wrapper';
import { useOpenFindingInSystemFlyout } from './hooks/use_open_finding_in_system_flyout';
import { useIsNativeDashboardsEnabled } from '../dashboards/native';

const CSP_DASHBOARD_PATH = `${CLOUD_SECURITY_POSTURE_BASE_PATH}/dashboard`;
const CNVM_DASHBOARD_PATH = `${CLOUD_SECURITY_POSTURE_BASE_PATH}/vulnerability_dashboard`;

// This exists only for the type signature cast
const CloudPostureSpyRoute = ({ pageName, ...rest }: { pageName?: CloudSecurityPosturePageId }) => (
  <SpyRoute pageName={pageName as SecurityPageName | undefined} {...rest} />
);

const cspSecuritySolutionContext: CspSecuritySolutionContext = {
  getFiltersGlobalComponent: () => FiltersGlobal,
  getSpyRouteComponent: () => CloudPostureSpyRoute,
  useOpenFindingInSystemFlyout,
};

const CloudSecurityPosture = () => {
  const { cloudSecurityPosture } = useKibana().services;
  const CloudSecurityPostureRouter = cloudSecurityPosture.getCloudSecurityPostureRouter();
  const isNativeDashboardsEnabled = useIsNativeDashboardsEnabled();

  return (
    <PluginTemplateWrapper>
      <Routes>
        {/* The CSP compliance and CNVM views are retired with the Security Dashboards section */}
        {isNativeDashboardsEnabled && (
          <Route path={CSP_DASHBOARD_PATH}>
            <Redirect to={findingsNavigation.findings_default.path} />
          </Route>
        )}
        {isNativeDashboardsEnabled && (
          <Route path={CNVM_DASHBOARD_PATH}>
            <Redirect to={findingsNavigation.vulnerabilities.path} />
          </Route>
        )}
        <Route>
          <CloudSecurityPostureRouter securitySolutionContext={cspSecuritySolutionContext} />
        </Route>
      </Routes>
    </PluginTemplateWrapper>
  );
};

CloudSecurityPosture.displayName = 'CloudSecurityPosture';

export const routes: SecuritySubPluginRoutes = [
  {
    path: CLOUD_SECURITY_POSTURE_BASE_PATH,
    component: withSecurityRoutePageWrapper(
      CloudSecurityPosture,
      SecurityPageName.cloudSecurityPostureDashboard,
      { omitSpyRoute: true }
    ),
  },
];

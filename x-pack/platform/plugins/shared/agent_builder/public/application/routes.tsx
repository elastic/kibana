/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Route, Routes } from '@kbn/shared-ux-router';
import { useExecutionContext } from '@kbn/kibana-react-plugin/public';
import React, { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { TrackApplicationView } from '@kbn/usage-collection-plugin/public';

import { AppLayout } from './components/layout/app_layout';
import { RootRedirect } from './components/redirects/root_redirect';
import { LegacyManageRedirect } from './components/redirects/legacy_manage_redirect';
import { DroppedAgentPageRedirect } from './components/redirects/dropped_agent_page_redirect';
import { LegacyConversationRedirect } from './components/redirects/legacy_conversation_redirect';
import { AgentRouteGuard } from './components/redirects/agent_route_guard';
import { HostedAppRoute } from './components/hosted_app/hosted_app_route';
import { getEnabledRoutes, getViewIdForPathname } from './route_config';
import { useRouteAccessConfig } from './hooks/use_route_access_config';
import { useKibana } from './hooks/use_kibana';
import { useHostedApps } from './hooks/use_hosted_apps';

export const AgentBuilderRoutes: React.FC<{}> = () => {
  const routeAccessConfig = useRouteAccessConfig();
  const { pathname } = useLocation();
  const {
    services: { executionContext },
  } = useKibana();

  const enabledRoutes = useMemo(() => getEnabledRoutes(routeAccessConfig), [routeAccessConfig]);
  const hostedApps = useHostedApps();

  const viewId = useMemo(
    () => getViewIdForPathname(pathname, enabledRoutes),
    [pathname, enabledRoutes]
  );

  useExecutionContext(executionContext, { type: 'application', page: viewId });

  return (
    <AppLayout>
      {/* Redirects restricted users off any agent that isn't their space
          default. No-op for admins, unconfigured spaces, and non-agent routes. */}
      <AgentRouteGuard>
        <Routes>
          {enabledRoutes.map((route) => (
            <Route key={route.path} path={route.path} exact>
              <TrackApplicationView viewId={route.viewId}>{route.element}</TrackApplicationView>
            </Route>
          ))}

          {/* Apps hosted inside Arc - each owns every path below its own segment */}
          {hostedApps.map((app) => (
            <Route key={app.id} path={`/${app.id}`}>
              <HostedAppRoute app={app} />
            </Route>
          ))}

          {/* Legacy routes - redirect to new structure */}
          <Route path="/conversations/:conversationId">
            <LegacyConversationRedirect />
          </Route>

          {/* Per-agent pages that no longer exist - redirect to the agent page */}
          <Route path="/agents/:agentId/:page(overview|skills|plugins|connectors|tools)" exact>
            <DroppedAgentPageRedirect />
          </Route>

          {/* Old /manage/* paths reached through links built from the app id */}
          <Route path="/manage">
            <LegacyManageRedirect />
          </Route>

          {/* Root and unknown paths - redirect to the last used agent's new chat */}
          <Route>
            <RootRedirect />
          </Route>
        </Routes>
      </AgentRouteGuard>
    </AppLayout>
  );
};

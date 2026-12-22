/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import useObservable from 'react-use/lib/useObservable';
import type { AppMountParameters } from '@kbn/core/public';
import { EuiPortal } from '@elastic/eui';
import type { History } from 'history';
import { Redirect, useRouteMatch } from 'react-router-dom';
import { Router, Routes, Route } from '@kbn/shared-ux-router';
import { QueryClientProvider } from '@kbn/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { EuiThemeProvider } from '@kbn/kibana-react-plugin/common';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { KibanaRenderContextProvider } from '@kbn/react-kibana-context-render';
import { RedirectAppLinks } from '@kbn/shared-ux-link-redirect-app';

import type { FleetConfigType, FleetStartServices } from '../../plugin';

import {
  ConfigContext,
  FleetStatusProvider,
  type FleetStatusProviderProps,
  KibanaVersionContext,
  useFleetStatus,
  useAuthz,
  AddIntegrationModalContext,
} from '../../hooks';
import { SpaceSettingsContextProvider } from '../../hooks/use_space_settings_context';

import { FleetServerFlyout } from '../fleet/components';

import { ErrorLayout, PermissionsError } from '../../layouts/error';

import { AgentPolicyContextProvider, useFlyoutContext } from './hooks';
import { INTEGRATIONS_ROUTING_PATHS, pagePathGetters } from './constants';

import type { UIExtensionsStorage } from './types';
import type { AddIntegrationModalStart } from './add_integration_modal/types';

import { EPMApp } from './sections/epm';

import { PackageInstallProvider, UIExtensionsContext, FlyoutContextProvider } from './hooks';
import { IntegrationsHeader } from './components/header';
import { AgentEnrollmentFlyout } from './components';
import { ReadOnlyContextProvider } from './hooks/use_read_only_context';
import { integrationsQueryClient } from './query_client';
import { canAccessIntegrations } from './can_access_integrations';

const EmptyContext = () => <></>;

/**
 * Fleet Application context all the way down to the Router, but with no permissions or setup checks
 * and no routes defined
 */
export const IntegrationsAppContext: React.FC<{
  basepath: string;
  startServices: FleetStartServices;
  config: FleetConfigType;
  history: AppMountParameters['history'];
  kibanaVersion: string;
  extensions: UIExtensionsStorage;
  setHeaderActionMenu: AppMountParameters['setHeaderActionMenu'];
  /** The Add integration modal from Fleet's start contract, hosted by the Integrations pages. */
  addIntegrationModal?: AddIntegrationModalStart;
  /** For testing purposes only */
  routerHistory?: History<any>; // TODO remove
  fleetStatus?: FleetStatusProviderProps;
  children: React.ReactNode;
}> = memo(
  ({
    children,
    startServices,
    config,
    history,
    kibanaVersion,
    extensions,
    setHeaderActionMenu,
    addIntegrationModal,
    fleetStatus,
  }) => {
    const XXL_BREAKPOINT = 1600;
    const isDarkMode = useObservable(
      startServices.theme.theme$,
      startServices.theme.getTheme()
    ).darkMode;
    const CloudContext = startServices.cloud?.CloudContextProvider || EmptyContext;

    return (
      <KibanaRenderContextProvider
        {...startServices}
        theme={startServices.theme}
        modify={{
          breakpoint: {
            xxl: XXL_BREAKPOINT,
          },
        }}
      >
        <RedirectAppLinks
          coreStart={{
            application: startServices.application,
          }}
        >
          <KibanaContextProvider services={{ ...startServices }}>
            <ConfigContext.Provider value={config}>
              <KibanaVersionContext.Provider value={kibanaVersion}>
                {/* TODO: This should be removed since theme is passed to `KibanaRenderContextProvider`,
                however, removing this breaks usages of `props.theme.eui` in styled components */}
                <EuiThemeProvider darkMode={isDarkMode}>
                  <QueryClientProvider client={integrationsQueryClient}>
                    <ReactQueryDevtools initialIsOpen={false} />
                    <UIExtensionsContext.Provider value={extensions}>
                      <AddIntegrationModalContext.Provider value={addIntegrationModal}>
                        <FleetStatusProvider defaultFleetStatus={fleetStatus}>
                          <SpaceSettingsContextProvider>
                            <startServices.customIntegrations.ContextProvider>
                              <CloudContext>
                                <Router history={history}>
                                  <ReadOnlyContextProvider>
                                    <AgentPolicyContextProvider>
                                      <PackageInstallProvider startServices={startServices}>
                                        <FlyoutContextProvider>
                                          <IntegrationsHeader
                                            {...{ setHeaderActionMenu, startServices }}
                                          />
                                          {children}
                                        </FlyoutContextProvider>
                                      </PackageInstallProvider>
                                    </AgentPolicyContextProvider>
                                  </ReadOnlyContextProvider>
                                </Router>
                              </CloudContext>
                            </startServices.customIntegrations.ContextProvider>
                          </SpaceSettingsContextProvider>
                        </FleetStatusProvider>
                      </AddIntegrationModalContext.Provider>
                    </UIExtensionsContext.Provider>
                  </QueryClientProvider>
                </EuiThemeProvider>
              </KibanaVersionContext.Provider>
            </ConfigContext.Provider>
          </KibanaContextProvider>
        </RedirectAppLinks>
      </KibanaRenderContextProvider>
    );
  }
);

export const AppRoutes = memo(() => {
  const flyoutContext = useFlyoutContext();
  const fleetStatus = useFleetStatus();
  const authz = useAuthz();
  const isAddIntegrationsPath = !!useRouteMatch(
    INTEGRATIONS_ROUTING_PATHS.add_integration_to_policy
  );
  const allowedToAccess = canAccessIntegrations(authz);
  const missingPrivilegesString = 'MISSING_PRIVILEGES';

  if (!allowedToAccess) {
    return (
      <ErrorLayout isAddIntegrationsPath={isAddIntegrationsPath}>
        <PermissionsError callingApplication="Integrations" error={missingPrivilegesString} />
      </ErrorLayout>
    );
  }

  if (isAddIntegrationsPath && !authz.integrations.all) {
    return (
      <ErrorLayout isAddIntegrationsPath={isAddIntegrationsPath}>
        <PermissionsError callingApplication="Integrations" error={missingPrivilegesString} />
      </ErrorLayout>
    );
  }

  return (
    <>
      <Routes>
        <Route path={INTEGRATIONS_ROUTING_PATHS.integrations}>
          <EPMApp />
        </Route>
        <Route
          render={({ location }) => {
            // BWC < 7.15 Fleet was using a hash router: redirect old routes using hash
            const shouldRedirectHash = location.pathname === '' && location.hash.length > 0;
            if (!shouldRedirectHash) {
              return <Redirect to={pagePathGetters.integrations_all({})[1]} />;
            }
            const pathname = location.hash.replace(/^#/, '');

            return (
              <Redirect
                to={{
                  ...location,
                  pathname,
                  hash: undefined,
                }}
              />
            );
          }}
        />
      </Routes>
      {flyoutContext.isEnrollmentFlyoutOpen && (
        <EuiPortal>
          <AgentEnrollmentFlyout
            defaultMode={
              fleetStatus.isReady && fleetStatus.missingRequirements?.includes('fleet_server')
                ? 'managed'
                : 'standalone'
            }
            isIntegrationFlow={true}
            onClose={() => flyoutContext.closeEnrollmentFlyout()}
          />
        </EuiPortal>
      )}
      {flyoutContext.isFleetServerFlyoutOpen && (
        <EuiPortal>
          <FleetServerFlyout onClose={() => flyoutContext.closeFleetServerFlyout()} />
        </EuiPortal>
      )}
    </>
  );
});

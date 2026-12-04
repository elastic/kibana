/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useState } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { QueryClientProvider } from '@kbn/react-query';
import { EuiThemeProvider } from '@kbn/kibana-react-plugin/common';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';

import { ConfigContext, FleetStatusProvider, KibanaVersionContext } from '../../hooks';
import { SpaceSettingsContextProvider } from '../../hooks/use_space_settings_context';
import { getFleetAppServices } from '../../services/fleet_app_services';

import {
  AgentPolicyContextProvider,
  FlyoutContextProvider,
  PackageInstallProvider,
  UIExtensionsContext,
} from './hooks';
import { ReadOnlyContextProvider } from './hooks/use_read_only_context';
import { integrationsQueryClient } from './query_client';

const PassThroughContext: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <>{children}</>
);

export interface EmbeddedIntegrationsProviderProps {
  /** Router path the embedded UI starts on. Defaults to `/`. */
  initialPath?: string;
  children: React.ReactNode;
}

/**
 * Lets Fleet UI render inside another app, such as the Add integration modal.
 *
 * Provides the same contexts as `IntegrationsAppContext`, without the parts that only make sense
 * when Integrations owns the page: the app header, the permission layout, and the Kibana render
 * context the host already provides. Routing runs on a memory history, so nothing rendered inside
 * can change the host's URL. Fleet's start services are read from Fleet itself, so a host does
 * not need to declare Fleet's start dependencies.
 */
export const EmbeddedIntegrationsProvider: React.FC<EmbeddedIntegrationsProviderProps> = memo(
  ({ initialPath = '/', children }) => {
    const { startServices, config, kibanaVersion, extensions } = getFleetAppServices();
    const [history] = useState(() => createMemoryHistory({ initialEntries: [initialPath] }));
    const { darkMode } = useObservable(startServices.theme.theme$, startServices.theme.getTheme());
    const CloudContext = startServices.cloud?.CloudContextProvider ?? PassThroughContext;

    return (
      <KibanaContextProvider services={{ ...startServices }}>
        <ConfigContext.Provider value={config}>
          <KibanaVersionContext.Provider value={kibanaVersion}>
            {/* Needed by styled-components that read `props.theme.eui`, as in IntegrationsAppContext */}
            <EuiThemeProvider darkMode={darkMode}>
              <QueryClientProvider client={integrationsQueryClient}>
                <UIExtensionsContext.Provider value={extensions}>
                  <FleetStatusProvider>
                    <SpaceSettingsContextProvider>
                      <startServices.customIntegrations.ContextProvider>
                        <CloudContext>
                          <Router history={history}>
                            <ReadOnlyContextProvider>
                              <AgentPolicyContextProvider>
                                <PackageInstallProvider startServices={startServices}>
                                  <FlyoutContextProvider>{children}</FlyoutContextProvider>
                                </PackageInstallProvider>
                              </AgentPolicyContextProvider>
                            </ReadOnlyContextProvider>
                          </Router>
                        </CloudContext>
                      </startServices.customIntegrations.ContextProvider>
                    </SpaceSettingsContextProvider>
                  </FleetStatusProvider>
                </UIExtensionsContext.Provider>
              </QueryClientProvider>
            </EuiThemeProvider>
          </KibanaVersionContext.Provider>
        </ConfigContext.Provider>
      </KibanaContextProvider>
    );
  }
);
EmbeddedIntegrationsProvider.displayName = 'EmbeddedIntegrationsProvider';

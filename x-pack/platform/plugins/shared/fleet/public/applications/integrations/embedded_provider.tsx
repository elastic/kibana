/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { createMemoryHistory } from 'history';
import type { ChromeStart } from '@kbn/core/public';
import { Router } from '@kbn/shared-ux-router';
import { QueryClientProvider } from '@kbn/react-query';
import { EuiThemeProvider } from '@kbn/kibana-react-plugin/common';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';

import type { FleetConfigType, FleetStartServices } from '../../plugin';
import type { UIExtensionsStorage } from '../../types';
import { ConfigContext, FleetStatusProvider, KibanaVersionContext } from '../../hooks';
import { SpaceSettingsContextProvider } from '../../hooks/use_space_settings_context';
import { PermissionsError } from '../../layouts/error';

import {
  AgentPolicyContextProvider,
  FlyoutContextProvider,
  PackageInstallProvider,
  UIExtensionsContext,
} from './hooks';
import { ReadOnlyContextProvider } from './hooks/use_read_only_context';
import { canAccessIntegrations } from './can_access_integrations';
import { integrationsQueryClient } from './query_client';

const PassThroughContext: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <>{children}</>
);

/**
 * The host owns the breadcrumbs and the document title, so the page-level calls Fleet makes on
 * them (`useBreadcrumbs`) do nothing while embedded.
 */
const createEmbeddedChrome = (chrome: ChromeStart): ChromeStart => ({
  ...chrome,
  setBreadcrumbs: () => {},
  docTitle: { ...chrome.docTitle, change: () => {}, reset: () => {} },
});

/** Fleet's own start services, config and UI extensions, which Fleet passes to embedded UI. */
export interface FleetAppServices {
  readonly startServices: FleetStartServices;
  readonly config: FleetConfigType;
  readonly kibanaVersion: string;
  readonly extensions: UIExtensionsStorage;
}

export interface EmbeddedIntegrationsProviderProps {
  /**
   * Fleet's services. Fleet passes its own from its start contract, so a host never has to
   * assemble them or declare Fleet's start dependencies.
   */
  services: FleetAppServices;
  /**
   * Router path the embedded UI starts on. Defaults to `/`. Read once on mount: changing it
   * afterwards has no effect, so remount the provider (for example with a new `key`) to start
   * somewhere else.
   */
  initialPath?: string;
  children: React.ReactNode;
}

/**
 * Lets Fleet UI render inside another app, such as the Add integration modal.
 *
 * Provides the same contexts as `IntegrationsAppContext`, without the parts that only make sense
 * when Integrations owns the page: the app header, the permission layout, and the Kibana render
 * context the host already provides. Router navigation stays in a memory history, and calls to
 * set breadcrumbs or the document title are ignored, so the host keeps its URL and chrome.
 *
 * Components that navigate through the `application` service or follow an absolute app link
 * (for example the current package card) still leave the host; embedding surfaces must avoid or
 * override those.
 *
 * Users the Integrations app would block get the same permission error here instead of
 * `children`, and none of Fleet's data providers mount for them.
 */
export const EmbeddedIntegrationsProvider: React.FC<EmbeddedIntegrationsProviderProps> = memo(
  ({
    services: { startServices, config, kibanaVersion, extensions },
    initialPath = '/',
    children,
  }) => {
    const [history] = useState(() => createMemoryHistory({ initialEntries: [initialPath] }));
    const { darkMode } = useObservable(startServices.theme.theme$, startServices.theme.getTheme());
    const CloudContext = startServices.cloud?.CloudContextProvider ?? PassThroughContext;
    const embeddedServices = useMemo(
      () => ({ ...startServices, chrome: createEmbeddedChrome(startServices.chrome) }),
      [startServices]
    );

    return (
      <KibanaContextProvider services={embeddedServices}>
        <ConfigContext.Provider value={config}>
          <KibanaVersionContext.Provider value={kibanaVersion}>
            {/* Needed by styled-components that read `props.theme.eui`, as in IntegrationsAppContext */}
            <EuiThemeProvider darkMode={darkMode}>
              {canAccessIntegrations(startServices.authz) ? (
                <QueryClientProvider client={integrationsQueryClient}>
                  <UIExtensionsContext.Provider value={extensions}>
                    <FleetStatusProvider>
                      <SpaceSettingsContextProvider>
                        <startServices.customIntegrations.ContextProvider>
                          <CloudContext>
                            <Router history={history}>
                              <ReadOnlyContextProvider>
                                <AgentPolicyContextProvider>
                                  <PackageInstallProvider startServices={embeddedServices}>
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
              ) : (
                <PermissionsError callingApplication="Integrations" error="MISSING_PRIVILEGES" />
              )}
            </EuiThemeProvider>
          </KibanaVersionContext.Provider>
        </ConfigContext.Provider>
      </KibanaContextProvider>
    );
  }
);
EmbeddedIntegrationsProvider.displayName = 'EmbeddedIntegrationsProvider';

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { Redirect } from 'react-router-dom';
import { Route } from '@kbn/shared-ux-router';

import type { RouteProps } from 'react-router-dom';

import type { CoreStart, AppMountParameters } from '@kbn/core/public';

import type { FleetConfigType, FleetStartServices } from '../../plugin';
import type { UIExtensionsStorage } from '../../types';

import type { AddIntegrationModalStart } from './add_integration_modal/types';

import { AppRoutes, IntegrationsAppContext } from './app';

// Loaded by Fleet's start contract from this chunk, so the modal shares the Integrations app chunk.
export { AddIntegrationModalBody, navigateToSelection } from './add_integration_modal';

export interface ProtectedRouteProps extends RouteProps {
  isAllowed?: boolean;
  restrictedPath?: string;
}

export const ProtectedRoute: React.FunctionComponent<ProtectedRouteProps> = ({
  isAllowed = false,
  restrictedPath = '/',
  ...routeProps
}: ProtectedRouteProps) => {
  return isAllowed ? <Route {...routeProps} /> : <Redirect to={{ pathname: restrictedPath }} />;
};

interface IntegrationsAppProps {
  basepath: string;
  startServices: FleetStartServices;
  config: FleetConfigType;
  history: AppMountParameters['history'];
  kibanaVersion: string;
  extensions: UIExtensionsStorage;
  setHeaderActionMenu: AppMountParameters['setHeaderActionMenu'];
  addIntegrationModal: AddIntegrationModalStart;
}
const IntegrationsApp = ({
  basepath,
  startServices,
  config,
  history,
  kibanaVersion,
  extensions,
  setHeaderActionMenu,
  addIntegrationModal,
}: IntegrationsAppProps) => {
  return (
    <IntegrationsAppContext
      basepath={basepath}
      startServices={startServices}
      config={config}
      history={history}
      kibanaVersion={kibanaVersion}
      extensions={extensions}
      setHeaderActionMenu={setHeaderActionMenu}
      addIntegrationModal={addIntegrationModal}
    >
      <AppRoutes />
    </IntegrationsAppContext>
  );
};

export function renderApp(
  startServices: FleetStartServices,
  { element, appBasePath, history, setHeaderActionMenu }: AppMountParameters,
  config: FleetConfigType,
  kibanaVersion: string,
  extensions: UIExtensionsStorage,
  UsageTracker: React.FC<{ children: React.ReactNode }>,
  addIntegrationModal: AddIntegrationModalStart
) {
  ReactDOM.render(
    <UsageTracker>
      <IntegrationsApp
        basepath={appBasePath}
        startServices={startServices}
        config={config}
        history={history}
        kibanaVersion={kibanaVersion}
        extensions={extensions}
        setHeaderActionMenu={setHeaderActionMenu}
        addIntegrationModal={addIntegrationModal}
      />
    </UsageTracker>,
    element
  );

  return () => {
    ReactDOM.unmountComponentAtNode(element);
  };
}

export const teardownIntegrations = (coreStart: CoreStart) => {
  coreStart.chrome.docTitle.reset();
  coreStart.chrome.setBreadcrumbs([]);
};

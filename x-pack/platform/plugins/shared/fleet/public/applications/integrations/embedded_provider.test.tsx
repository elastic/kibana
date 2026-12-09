/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { allowedExperimentalValues } from '../../../common/experimental_features';
import { useConfig, useKibanaVersion, useStartServices } from '../../hooks';
import { createConfigurationMock } from '../../mock/plugin_configuration';
import { createStartServices } from '../../mock/fleet_start_services';
import { ExperimentalFeaturesService } from '../../services/experimental_features';

import type { FleetAppServices } from './embedded_provider';
import { EmbeddedIntegrationsProvider } from './embedded_provider';
import { useBreadcrumbs } from './hooks';

const FleetProbe = () => {
  const { agents } = useConfig();
  const kibanaVersion = useKibanaVersion();
  const { authz } = useStartServices();
  const { pathname } = useLocation();

  return (
    <div>
      <span data-test-subj="pathname">{pathname}</span>
      <span data-test-subj="agentsEnabled">{String(agents.enabled)}</span>
      <span data-test-subj="kibanaVersion">{kibanaVersion}</span>
      <span data-test-subj="canInstall">{String(authz.integrations.installPackages)}</span>
      <Link data-test-subj="navigate" to="/detail/nginx/overview">
        navigate
      </Link>
    </div>
  );
};

const BreadcrumbsProbe = () => {
  useBreadcrumbs('integrations_all');
  return null;
};

describe('EmbeddedIntegrationsProvider', () => {
  const startServices = createStartServices();
  const fleetServices: FleetAppServices = {
    startServices,
    config: createConfigurationMock(),
    kibanaVersion: '9.4.0',
    extensions: {},
  };

  beforeEach(() => {
    ExperimentalFeaturesService.init(allowedExperimentalValues);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // Rendered under a bare I18nProvider, as a host would, with no Integrations app context.
  const renderInHost = (
    initialPath?: string,
    children: React.ReactNode = <FleetProbe />,
    services: FleetAppServices = fleetServices
  ) =>
    render(
      <I18nProvider>
        <EmbeddedIntegrationsProvider services={services} initialPath={initialPath}>
          {children}
        </EmbeddedIntegrationsProvider>
      </I18nProvider>
    );

  it('renders a Fleet component with Fleet services outside the Integrations app', () => {
    renderInHost();

    expect(screen.getByTestId('pathname')).toHaveTextContent(/^\/$/);
    expect(screen.getByTestId('agentsEnabled')).toHaveTextContent('true');
    expect(screen.getByTestId('kibanaVersion')).toHaveTextContent('9.4.0');
    expect(screen.getByTestId('canInstall')).toHaveTextContent('true');
  });

  it('starts on the given initial path', () => {
    renderInHost('/browse');

    expect(screen.getByTestId('pathname')).toHaveTextContent('/browse');
  });

  it('follows a router link inside the provider without changing the host URL', () => {
    const hostHref = window.location.href;
    renderInHost();

    fireEvent.click(screen.getByTestId('navigate'));

    expect(screen.getByTestId('pathname')).toHaveTextContent('/detail/nginx/overview');
    expect(window.location.href).toBe(hostHref);
    expect(startServices.application.navigateToUrl).not.toHaveBeenCalled();
    expect(startServices.application.navigateToApp).not.toHaveBeenCalled();
  });

  it("leaves the host's breadcrumbs and document title unchanged", () => {
    renderInHost(undefined, <BreadcrumbsProbe />);

    expect(startServices.chrome.setBreadcrumbs).not.toHaveBeenCalled();
    expect(startServices.chrome.docTitle.change).not.toHaveBeenCalled();
    expect(startServices.chrome.docTitle.reset).not.toHaveBeenCalled();
  });

  it('shows a permission error instead of its children to users without Integrations access', () => {
    renderInHost(undefined, undefined, {
      ...fleetServices,
      startServices: {
        ...startServices,
        authz: {
          ...startServices.authz,
          fleet: { ...startServices.authz.fleet, all: false },
          integrations: {
            ...startServices.authz.integrations,
            all: false,
            readIntegrationPolicies: false,
          },
        },
      },
    });

    expect(screen.getByTestId('missingPrivilegesPrompt')).toBeInTheDocument();
    expect(screen.queryByTestId('pathname')).not.toBeInTheDocument();
    expect(startServices.http.get).not.toHaveBeenCalled();
  });
});

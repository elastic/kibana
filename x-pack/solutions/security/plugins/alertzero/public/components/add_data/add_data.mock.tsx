/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { coreMock } from '@kbn/core/public/mocks';
import type { IntegrationPackage } from './group_integrations';

export const TEST_PACKAGES: IntegrationPackage[] = [
  {
    name: 'aws',
    title: 'AWS',
    version: '6.0.0',
    description: 'Collect logs and metrics from Amazon Web Services',
    icons: [{ src: '/img/logo_aws.svg' }],
    categories: ['security', 'cloud'],
    type: 'integration',
  },
  {
    name: 'crowdstrike',
    title: 'CrowdStrike',
    version: '2.0.0',
    description: 'Ingest CrowdStrike Falcon detections',
    icons: [{ src: '/img/logo-crowdstrike.svg' }],
    categories: ['security', 'edr_xdr'],
    type: 'integration',
  },
  {
    name: 'okta',
    title: 'Okta',
    version: '3.0.0',
    description: 'Collect Okta system logs',
    categories: ['security', 'iam'],
    type: 'integration',
  },
  {
    name: '1password',
    title: '1Password',
    version: '1.0.0',
    description: 'Collect 1Password events',
    icons: [{ src: '/img/1password.svg' }],
    categories: ['security', 'credential_management'],
    type: 'integration',
  },
];

interface RenderOptions {
  get?: jest.Mock;
  canReadFleet?: boolean;
  canBrowseIntegrations?: boolean;
  /** The deployment's public Elasticsearch URL, which only some deployments have. */
  elasticsearchUrl?: string;
  /** The managed OpenTelemetry endpoint, when the deployment has one. */
  otlpUrl?: string;
  canManageApiKeys?: boolean;
  post?: jest.Mock;
}

type CoreStartMock = ReturnType<typeof coreMock.createStart>;

interface RenderWithServicesResult extends RenderResult {
  core: CoreStartMock;
  get: jest.Mock;
  post: jest.Mock;
}

/** Renders with Kibana services whose Fleet access and HTTP responses each test controls. */
export const renderWithServices = (
  ui: ReactElement,
  {
    get = jest.fn().mockResolvedValue({ items: TEST_PACKAGES }),
    canReadFleet = true,
    canBrowseIntegrations = true,
    elasticsearchUrl,
    otlpUrl,
    canManageApiKeys = false,
    post = jest.fn(),
  }: RenderOptions = {}
): RenderWithServicesResult => {
  const core = coreMock.createStart();
  core.application.capabilities = {
    ...core.application.capabilities,
    fleet: { read: canReadFleet },
    navLinks: { integrations: canBrowseIntegrations },
    api_keys: { save: canManageApiKeys },
    management: { security: { api_keys: canManageApiKeys } },
  };
  core.application.getUrlForApp.mockImplementation(
    (appId: string, options?: { path?: string }) => `/app/${appId}${options?.path ?? ''}`
  );
  const services = {
    ...core,
    http: { ...core.http, get, post },
    cloud: {
      fetchElasticsearchConfig: async () => ({ elasticsearchUrl }),
      managedOtlp: otlpUrl ? { url: otlpUrl } : undefined,
    },
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    // Failed requests are part of the scenarios under test.
    logger: { log: () => {}, warn: () => {}, error: () => {} },
  });

  const result = render(
    <I18nProvider>
      <EuiProvider>
        <QueryClientProvider client={queryClient}>
          <KibanaContextProvider services={services}>{ui}</KibanaContextProvider>
        </QueryClientProvider>
      </EuiProvider>
    </I18nProvider>
  );

  return { ...result, core, get, post };
};

/** An error shaped like core's `HttpFetchError` for the given status. */
export const httpError = (status: number): Error =>
  Object.assign(new Error(`HTTP ${status}`), {
    name: 'HttpFetchError',
    request: {},
    response: { status },
  });

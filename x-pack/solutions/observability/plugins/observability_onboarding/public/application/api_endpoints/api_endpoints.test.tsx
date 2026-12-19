/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { MemoryRouter } from 'react-router-dom';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { ApiEndpointId } from '../../../common/api_endpoints';
import { ApiEndpoints } from './api_endpoints';
import { useApiEndpoints } from './use_api_endpoints';
import { useApiKeys } from './use_api_keys';

jest.mock('./use_api_endpoints', () => ({
  useApiEndpoints: jest.fn(),
}));

jest.mock('./use_api_keys', () => ({
  useApiKeys: jest.fn(),
}));

jest.mock('./endpoint_field', () => ({
  EndpointField: ({
    label,
    url,
    dataTestSubjSuffix = '',
  }: {
    label?: string;
    url?: string;
    dataTestSubjSuffix?: string;
  }) => (
    <div data-test-subj={`endpointFieldStub${dataTestSubjSuffix}`} data-label={label ?? ''}>
      {url}
    </div>
  ),
}));

jest.mock('./api_key_field', () => ({
  ApiKeyField: ({
    dataTestSubjSuffix = '',
    onCreate,
  }: {
    dataTestSubjSuffix?: string;
    onCreate: () => void;
  }) => (
    <button data-test-subj={`apiKeyFieldStub${dataTestSubjSuffix}`} onClick={onCreate}>
      Create API key
    </button>
  ),
}));

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

const mockUseApiEndpoints = useApiEndpoints as jest.MockedFunction<typeof useApiEndpoints>;
const mockUseApiKeys = useApiKeys as jest.MockedFunction<typeof useApiKeys>;
const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;
const mockGetManagementUrl = jest.fn();

const renderApiEndpoints = (initialEntry = '/', stacked = false) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <I18nProvider>
        <ApiEndpoints titleTag={stacked ? 'h2' : undefined} stacked={stacked} />
      </I18nProvider>
    </MemoryRouter>
  );

describe('ApiEndpoints', () => {
  beforeEach(() => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          url: 'https://otlp.example.com:443',
          usesManagedInput: true,
        },
      ],
      isLoading: false,
      isError: false,
      isForbidden: false,
    });
    mockUseApiKeys.mockReturnValue({
      encodedApiKeys: {},
      apiKeyIds: {},
      keyCreatedBeforeByEndpointId: {},
      createApiKey: jest.fn(),
    });
    mockGetManagementUrl.mockReturnValue(new Promise<string>(() => {}));
    mockUseKibana.mockReturnValue({
      services: {
        featureFlags: { useBooleanValue: jest.fn().mockReturnValue(false) },
        application: {
          capabilities: {
            api_keys: {
              save: true,
            },
          },
        },
        share: {
          url: {
            locators: {
              get: jest.fn().mockReturnValue({
                getUrl: mockGetManagementUrl,
              }),
            },
          },
        },
        http: {
          staticAssets: {
            getPluginAssetHref: jest.fn().mockReturnValue('supabase.svg'),
          },
        },
      },
    } as unknown as ReturnType<typeof useKibana>);
  });

  it('renders the section title as an h3 by default, for the V1 page', () => {
    renderApiEndpoints();

    expect(
      screen.getByRole('heading', { level: 3, name: 'Connect to an endpoint' })
    ).toBeInTheDocument();
  });

  it('renders the section title as an h2 when titleTag="h2" is passed, for the V2 page', () => {
    render(
      <MemoryRouter>
        <I18nProvider>
          <ApiEndpoints titleTag="h2" />
        </I18nProvider>
      </MemoryRouter>
    );

    expect(
      screen.getByRole('heading', { level: 2, name: 'Connect to an endpoint' })
    ).toBeInTheDocument();
  });

  it('describes managed inputs and links to managed inputs documentation', () => {
    const { container } = renderApiEndpoints();
    const learnMoreLink = container.querySelector(
      '[data-test-subj="observabilityOnboardingApiEndpointsLearnMore"]'
    );

    expect(
      screen.getByText(/Send data to your deployment's managed inputs, using an API key./)
    ).toBeInTheDocument();
    expect(learnMoreLink).toHaveAttribute('href', 'https://ela.st/managed-inputs');
  });

  it('explains missing privileges instead of asking for a refresh when the request is forbidden', () => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.Elasticsearch,
          label: 'Elasticsearch',
          euiIconType: 'logoElasticsearch',
          usesManagedInput: false,
        },
      ],
      isLoading: false,
      isError: false,
      isForbidden: true,
    });

    renderApiEndpoints();

    expect(
      screen.getByText(
        "You don't have permission to view endpoint details. Contact your administrator."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Could not load endpoint details. Refresh the page to try again.')
    ).not.toBeInTheDocument();
  });

  it('asks for a refresh when loading endpoint details fails for another reason', () => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.Elasticsearch,
          label: 'Elasticsearch',
          euiIconType: 'logoElasticsearch',
          usesManagedInput: false,
        },
      ],
      isLoading: false,
      isError: true,
      isForbidden: false,
    });

    renderApiEndpoints();

    expect(
      screen.getByText('Could not load endpoint details. Refresh the page to try again.')
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "You don't have permission to view endpoint details. Contact your administrator."
      )
    ).not.toBeInTheDocument();
  });

  it('describes direct endpoints when managed OTLP is unavailable', () => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.Prometheus,
          label: 'Prometheus',
          logo: 'prometheus',
          url: 'http://localhost:9200/_prometheus/api/v1/write',
          usesManagedInput: false,
        },
      ],
      isLoading: false,
      isError: false,
      isForbidden: false,
    });

    const { container } = renderApiEndpoints();
    const learnMoreLink = container.querySelector(
      '[data-test-subj="observabilityOnboardingApiEndpointsLearnMore"]'
    );

    expect(
      screen.getByText(/Access your deployment's endpoints and API keys directly./)
    ).toBeInTheDocument();
    expect(learnMoreLink).toHaveAttribute('href', 'https://ela.st/connect-deployment-endpoints');
  });

  it('updates the helper text to match the selected endpoint type', () => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.Prometheus,
          label: 'Prometheus',
          logo: 'prometheus',
          url: 'http://localhost:9200/_prometheus/api/v1/write',
          usesManagedInput: false,
        },
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          logo: 'opentelemetry',
          url: 'https://managed-otlp.example.elastic.dev:443',
          usesManagedInput: true,
        },
      ],
      isLoading: false,
      isError: false,
      isForbidden: false,
    });

    const { container } = renderApiEndpoints();

    expect(
      screen.getByText(/Access your deployment's endpoints and API keys directly./)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /OpenTelemetry/ }));

    expect(
      screen.getByText(/Send data to your deployment's managed inputs, using an API key./)
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-test-subj="observabilityOnboardingApiEndpointsLearnMore"]')
    ).toHaveAttribute('href', 'https://ela.st/managed-inputs');
  });

  describe('endpoint tabs', () => {
    const availableEndpoints: ReturnType<typeof useApiEndpoints> = {
      endpoints: [
        {
          id: ApiEndpointId.Prometheus,
          label: 'Prometheus',
          url: 'https://otlp.example.com/sources/prometheus-remote-write/_default_/api/v1/write',
          usesManagedInput: true,
        },
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          url: 'https://otlp.example.com',
          usesManagedInput: true,
        },
        {
          id: ApiEndpointId.Elasticsearch,
          label: 'Elasticsearch',
          euiIconType: 'logoElasticsearch',
          url: 'https://es.example.com',
          usesManagedInput: false,
        },
        {
          id: ApiEndpointId.Supabase,
          label: 'Supabase',
          fieldLabel: 'Supabase logs endpoint',
          url: 'https://otlp.example.com/sources/supabase/_default_/v1/logs',
          usesManagedInput: true,
        },
        {
          id: ApiEndpointId.Vercel,
          label: 'Vercel',
          fieldLabel: 'Vercel endpoint',
          url: 'https://otlp.example.com/sources/vercel/_default_',
          usesManagedInput: true,
        },
      ],
      managedBulkUrl: 'https://otlp.example.com:443/_es',
      isLoading: false,
      isError: false,
      isForbidden: false,
    };

    beforeEach(() => {
      mockUseApiEndpoints.mockReturnValue(availableEndpoints);
    });

    it('shows all available protocols as sections on the Endpoints page', () => {
      renderApiEndpoints('/endpoints', true);

      expect(screen.queryByRole('tab')).not.toBeInTheDocument();
      expect(
        screen.getByText('URLs for clients and services to send data to Elastic.')
      ).toBeInTheDocument();
      expect(
        screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
      ).toEqual(['Prometheus', 'OpenTelemetry', 'Supabase', 'Vercel', 'Elasticsearch']);
      expect(screen.getByText('https://es.example.com')).toBeInTheDocument();
      expect(screen.getByText('https://otlp.example.com:443/_es')).toBeInTheDocument();
      expect(
        screen.getByText(/There are two ways to send data to Elasticsearch/)
      ).toBeInTheDocument();
    });

    it('selects the first tab when the link names no endpoint', () => {
      renderApiEndpoints('/endpoints');

      expect(
        screen.getByTestId(`observabilityOnboardingApiEndpointTab-${ApiEndpointId.Prometheus}`)
      ).toHaveAttribute('aria-selected', 'true');
      expect(
        screen.queryByTestId('observabilityOnboardingApiEndpointsDeepLinkUnavailable')
      ).not.toBeInTheDocument();
    });

    it('selects the linked endpoint tab', () => {
      renderApiEndpoints('/endpoints?endpoint=elasticsearch');

      expect(
        screen.getByTestId(`observabilityOnboardingApiEndpointTab-${ApiEndpointId.Elasticsearch}`)
      ).toHaveAttribute('aria-selected', 'true');
    });

    it.each([
      ['supabase', 'Supabase', 'Supabase logs endpoint'],
      ['vercel', 'Vercel', 'Vercel endpoint'],
    ])('selects and shows the fields for %s', (id, name, label) => {
      renderApiEndpoints(`/endpoints?endpoint=${id}`);

      expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId(`endpointFieldStub-${id}`)).toHaveAttribute('data-label', label);
      expect(screen.getByTestId(`apiKeyFieldStub-${id}`)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    });

    it('explains when the linked endpoint is not available', () => {
      mockUseApiEndpoints.mockReturnValue({
        ...availableEndpoints,
        endpoints: availableEndpoints.endpoints.filter(({ id }) => id !== ApiEndpointId.Vercel),
      });
      renderApiEndpoints('/endpoints?endpoint=vercel');

      expect(
        screen.getByTestId('observabilityOnboardingApiEndpointsDeepLinkUnavailable')
      ).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Prometheus' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
    });

    it('links to API Keys for Elasticsearch and creates the Managed bulk key inline', async () => {
      const createApiKey = jest.fn();
      mockUseApiKeys.mockReturnValue({
        encodedApiKeys: {},
        apiKeyIds: {},
        keyCreatedBeforeByEndpointId: {},
        createApiKey,
      });
      const apiKeysUrl = '/s/example/app/management/security/api_keys';
      mockGetManagementUrl.mockResolvedValue(apiKeysUrl);
      renderApiEndpoints('/endpoints?endpoint=elasticsearch');

      expect(
        await screen.findByRole('link', {
          name: 'Create an Elasticsearch API key in Kibana',
        })
      ).toHaveAttribute('href', apiKeysUrl);
      expect(screen.getByTestId('endpointFieldStub')).toHaveAttribute(
        'data-label',
        'Elasticsearch endpoint'
      );
      expect(screen.getByText('https://es.example.com')).toBeInTheDocument();
      expect(screen.getByTestId('endpointFieldStub-managedBulk')).toHaveAttribute(
        'data-label',
        'Managed bulk endpoint'
      );
      expect(screen.getByText('https://otlp.example.com:443/_es')).toBeInTheDocument();
      expect(
        screen.getByText(/Managed bulk acknowledges accepted writes immediately/)
      ).toHaveTextContent('logs-*, metrics-*, or traces-* data streams');
      expect(
        screen.getByText(/Managed bulk acknowledges accepted writes immediately/)
      ).toHaveTextContent(
        'buffers them for asynchronous indexing to absorb spikes and reduce HTTP 429 responses'
      );
      expect(screen.getByRole('link', { name: /Managed bulk docs/ })).toHaveAttribute(
        'href',
        'https://www.elastic.co/docs/reference/managed-inputs/elasticsearch-bulk'
      );

      expect(screen.queryByTestId('apiKeyFieldStub')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('apiKeyFieldStub-managedBulk'));
      expect(createApiKey.mock.calls).toEqual([[ApiEndpointId.Elasticsearch]]);
    });

    it('shows only the Elasticsearch endpoint when there is no managed bulk URL', () => {
      mockUseApiEndpoints.mockReturnValue({ ...availableEndpoints, managedBulkUrl: undefined });
      renderApiEndpoints('/endpoints?endpoint=elasticsearch');

      expect(screen.getByText('https://es.example.com')).toBeInTheDocument();
      expect(screen.queryByTestId('endpointFieldStub-managedBulk')).not.toBeInTheDocument();
      expect(
        screen.queryByText(/There are two ways to send data to Elasticsearch/)
      ).not.toBeInTheDocument();
    });
  });
});

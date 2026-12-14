/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';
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
  ApiKeyField: ({ dataTestSubjSuffix = '' }: { dataTestSubjSuffix?: string }) => (
    <div data-test-subj={`apiKeyFieldStub${dataTestSubjSuffix}`} />
  ),
}));

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

const mockUseApiEndpoints = useApiEndpoints as jest.MockedFunction<typeof useApiEndpoints>;
const mockUseApiKeys = useApiKeys as jest.MockedFunction<typeof useApiKeys>;
const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;

const renderApiEndpoints = (initialEntry = '/') =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <I18nProvider>
        <ApiEndpoints />
      </I18nProvider>
    </MemoryRouter>
  );

describe('ApiEndpoints', () => {
  beforeEach(() => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.Elasticsearch,
          label: 'Elasticsearch',
          euiIconType: 'logoElasticsearch',
          url: 'https://otlp.example.com:443/_es',
          usesManagedInput: true,
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [],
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
                getUrl: jest.fn().mockReturnValue(new Promise<string>(() => {})),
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
      screen.getByRole('heading', { level: 3, name: 'Connect directly to the endpoint' })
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
      screen.getByRole('heading', { level: 2, name: 'Connect directly to the endpoint' })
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
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [],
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
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [],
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
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [],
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
          additionalEndpoints: [],
        },
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          logo: 'opentelemetry',
          url: 'https://managed-otlp.example.elastic.dev:443',
          usesManagedInput: true,
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [],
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

  it('renders a full vendor row with its own API key field on the OpenTelemetry tab', () => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          logo: 'opentelemetry',
          url: 'https://otlp.example.com:443',
          usesManagedInput: true,
          additionalEndpoints: [
            {
              id: ApiEndpointId.Supabase,
              cardTitle: 'Supabase',
              fieldLabel: 'Supabase logs endpoint',
              logo: 'supabase' as const,
              url: 'https://otlp.example.com:443/sources/supabase/_default_/v1/logs',
            },
          ],
        },
      ],
      popoverEndpoints: [],
      isLoading: false,
      isError: false,
      isForbidden: false,
    });

    renderApiEndpoints();

    expect(screen.getByTestId('endpointFieldStub-supabase')).toHaveAttribute(
      'data-label',
      'Supabase logs endpoint'
    );
    expect(screen.getByTestId('apiKeyFieldStub-supabase')).toBeInTheDocument();
  });

  it('renders no vendor endpoint fields when the selected endpoint has none', () => {
    renderApiEndpoints();

    expect(screen.queryByTestId('endpointFieldStub-supabase')).not.toBeInTheDocument();
    expect(screen.queryByTestId('endpointFieldStub-vercel')).not.toBeInTheDocument();
  });

  it('hides vendor endpoint fields after switching to a tab without them', () => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          logo: 'opentelemetry',
          url: 'https://otlp.example.com:443',
          usesManagedInput: true,
          additionalEndpoints: [
            {
              id: ApiEndpointId.Supabase,
              cardTitle: 'Supabase',
              fieldLabel: 'Supabase logs endpoint',
              logo: 'supabase' as const,
              url: 'https://otlp.example.com:443/sources/supabase/_default_/v1/logs',
            },
            {
              id: ApiEndpointId.Vercel,
              cardTitle: 'Vercel',
              fieldLabel: 'Vercel endpoint',
              logo: 'vercel_black' as const,
              url: 'https://otlp.example.com:443/sources/vercel/_default_',
            },
          ],
        },
        {
          id: ApiEndpointId.Prometheus,
          label: 'Prometheus',
          logo: 'prometheus',
          url: 'https://otlp.example.com:443/sources/prometheus-remote-write/_default_/api/v1/write',
          usesManagedInput: true,
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [],
      isLoading: false,
      isError: false,
      isForbidden: false,
    });

    renderApiEndpoints();

    expect(screen.getByTestId('endpointFieldStub-supabase')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('observabilityOnboardingApiEndpointTab-prometheus'));

    expect(screen.queryByTestId('endpointFieldStub-supabase')).not.toBeInTheDocument();
    expect(screen.queryByTestId('endpointFieldStub-vercel')).not.toBeInTheDocument();
  });
  it('hides the More button when no popover endpoints resolve', () => {
    renderApiEndpoints();

    expect(
      screen.queryByTestId('observabilityOnboardingMoreEndpointsButton')
    ).not.toBeInTheDocument();
  });

  it('opens the Other endpoints popover with vendor cards', async () => {
    mockUseApiEndpoints.mockReturnValue({
      endpoints: [
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          logo: 'opentelemetry',
          url: 'https://otlp.example.com:443',
          usesManagedInput: true,
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [
        {
          id: ApiEndpointId.Supabase,
          cardTitle: 'Supabase',
          fieldLabel: 'Supabase logs endpoint',
          logo: 'supabase' as const,
          url: 'https://otlp.example.com:443/sources/supabase/_default_/v1/logs',
        },
        {
          id: ApiEndpointId.Vercel,
          cardTitle: 'Vercel',
          fieldLabel: 'Vercel endpoint',
          logo: 'vercel_black' as const,
          url: 'https://otlp.example.com:443/sources/vercel/_default_',
        },
      ],
      isLoading: false,
      isError: false,
      isForbidden: false,
    });

    renderApiEndpoints();

    fireEvent.click(screen.getByTestId('observabilityOnboardingMoreEndpointsButton'));
    await waitForEuiPopoverOpen();

    expect(screen.getByText('Other endpoints')).toBeInTheDocument();
    expect(screen.getByTestId('endpointFieldStub-supabase-popover')).toBeInTheDocument();
    expect(screen.getByTestId('endpointFieldStub-vercel-popover')).toBeInTheDocument();
    expect(screen.getByTestId('apiKeyFieldStub-supabase-popover')).toBeInTheDocument();
    expect(screen.getByTestId('apiKeyFieldStub-vercel-popover')).toBeInTheDocument();
  });

  describe('deep link', () => {
    const threeTabs = {
      endpoints: [
        {
          id: ApiEndpointId.Prometheus,
          label: 'Prometheus',
          url: 'https://otlp.example.com/sources/prometheus-remote-write/_default_/api/v1/write',
          usesManagedInput: true,
          additionalEndpoints: [],
        },
        {
          id: ApiEndpointId.OpenTelemetry,
          label: 'OpenTelemetry',
          url: 'https://otlp.example.com',
          usesManagedInput: true,
          additionalEndpoints: [
            {
              id: ApiEndpointId.Supabase,
              cardTitle: 'Supabase',
              fieldLabel: 'Supabase logs endpoint',
              url: 'https://otlp.example.com/sources/supabase',
            },
          ],
        },
        {
          id: ApiEndpointId.Elasticsearch,
          label: 'Elasticsearch',
          euiIconType: 'logoElasticsearch',
          url: 'https://otlp.example.com:443/_es',
          usesManagedInput: true,
          additionalEndpoints: [],
        },
      ],
      popoverEndpoints: [],
      isLoading: false,
      isError: false,
      isForbidden: false,
    } as unknown as ReturnType<typeof useApiEndpoints>;

    beforeEach(() => {
      mockUseApiEndpoints.mockReturnValue(threeTabs);
    });

    it('focuses the section heading when the link names the section', () => {
      renderApiEndpoints('/?section=apiEndpoints');

      expect(
        screen.getByRole('heading', { name: 'Connect directly to the endpoint' })
      ).toHaveFocus();
    });

    it('does not move focus without the section param', () => {
      renderApiEndpoints('/');

      expect(
        screen.getByRole('heading', { name: 'Connect directly to the endpoint' })
      ).not.toHaveFocus();
    });

    it('selects the linked endpoint tab', () => {
      renderApiEndpoints('/?section=apiEndpoints&endpoint=elasticsearch');

      expect(
        screen.getByTestId(`observabilityOnboardingApiEndpointTab-${ApiEndpointId.Elasticsearch}`)
      ).toHaveAttribute('aria-selected', 'true');
    });

    it('selects the tab that lists a linked vendor endpoint', () => {
      renderApiEndpoints('/?section=apiEndpoints&endpoint=supabase');

      expect(
        screen.getByTestId(`observabilityOnboardingApiEndpointTab-${ApiEndpointId.OpenTelemetry}`)
      ).toHaveAttribute('aria-selected', 'true');
    });

    it('explains when the linked endpoint is not available', () => {
      renderApiEndpoints('/?section=apiEndpoints&endpoint=vercel');

      expect(
        screen.getByTestId('observabilityOnboardingApiEndpointsDeepLinkUnavailable')
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`observabilityOnboardingApiEndpointTab-${ApiEndpointId.Prometheus}`)
      ).toHaveAttribute('aria-selected', 'true');
    });

    it('labels the managed _bulk endpoint as the managed bulk endpoint', () => {
      renderApiEndpoints('/?section=apiEndpoints&endpoint=elasticsearch');

      expect(screen.getByTestId('endpointFieldStub')).toHaveAttribute(
        'data-label',
        'Managed bulk endpoint'
      );
    });
  });
});

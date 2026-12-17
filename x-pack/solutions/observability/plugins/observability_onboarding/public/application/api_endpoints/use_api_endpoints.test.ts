/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core-http-browser';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { FETCH_STATUS, useFetcher } from '../../hooks/use_fetcher';
import { useManagedOtlpServiceAvailability } from '../shared/use_managed_otlp_service_availability';
import {
  IS_MANAGED_OTLP_SERVICE_PRW_ENDPOINT_ENABLED,
  IS_VENDOR_ENDPOINTS_ENABLED,
} from '../../../common/feature_flags';
import { useApiEndpoints } from './use_api_endpoints';

jest.mock('../../hooks/use_fetcher', () => {
  const actual = jest.requireActual('../../hooks/use_fetcher');
  return {
    ...actual,
    useFetcher: jest.fn(),
  };
});

jest.mock('../shared/use_managed_otlp_service_availability', () => ({
  useManagedOtlpServiceAvailability: jest.fn(),
}));

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

const mockUseFetcher = useFetcher as jest.MockedFunction<typeof useFetcher>;
const mockUseManagedOtlpServiceAvailability =
  useManagedOtlpServiceAvailability as jest.MockedFunction<
    typeof useManagedOtlpServiceAvailability
  >;
const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;

interface Options {
  isManagedOtlpServiceAvailable?: boolean;
  isServerless?: boolean;
  managedOtlpPrwEndpointEnabled?: boolean;
  vendorEndpointsEnabled?: boolean;
  elasticsearchUrl?: string;
  managedOtlpServiceUrl?: string;
  status?: FETCH_STATUS;
  errorStatusCode?: number;
}

const setup = ({
  isManagedOtlpServiceAvailable = false,
  isServerless = false,
  managedOtlpPrwEndpointEnabled = false,
  vendorEndpointsEnabled = true,
  elasticsearchUrl = 'https://es.example.com',
  managedOtlpServiceUrl = '',
  status = FETCH_STATUS.SUCCESS,
  errorStatusCode,
}: Options = {}) => {
  mockUseManagedOtlpServiceAvailability.mockReturnValue(isManagedOtlpServiceAvailable);
  mockUseKibana.mockReturnValue({
    services: {
      context: { isServerless },
      featureFlags: {
        useBooleanValue: jest.fn().mockImplementation((key: string) => {
          if (key === IS_VENDOR_ENDPOINTS_ENABLED) {
            return vendorEndpointsEnabled;
          }
          if (key === IS_MANAGED_OTLP_SERVICE_PRW_ENDPOINT_ENABLED) {
            return managedOtlpPrwEndpointEnabled;
          }
          return false;
        }),
      },
    },
  } as unknown as ReturnType<typeof useKibana>);
  mockUseFetcher.mockReturnValue({
    data: { elasticsearchUrl, managedOtlpServiceUrl },
    status,
    error: errorStatusCode
      ? ({ response: { status: errorStatusCode } } as unknown as IHttpFetchError<ResponseErrorBody>)
      : undefined,
    refetch: jest.fn(),
  });

  return renderHook(() => useApiEndpoints());
};

const findEndpoint = (result: ReturnType<typeof setup>['result'], id: string) =>
  result.current.endpoints.find((endpoint) => endpoint.id === id);

describe('useApiEndpoints', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('exposes the Elasticsearch URL returned by the server', () => {
    const { result } = setup({ elasticsearchUrl: 'https://es.example.com' });

    expect(result.current.isLoading).toBe(false);
    expect(findEndpoint(result, 'elasticsearch')?.url).toBe('https://es.example.com');
  });

  it('builds the managed Elasticsearch-compatible URL from the managed OTLP URL', () => {
    const { result } = setup({
      isServerless: false,
      elasticsearchUrl: 'https://es.example.com',
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'elasticsearch')?.url).toBe('https://otlp.example.com:443/_es');
  });

  it('reports the OpenTelemetry endpoint as a managed input when the managed service is available', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'opentelemetry')?.usesManagedInput).toBe(true);
  });

  it('reports the Elasticsearch endpoint as direct when the managed OTLP URL is blank', () => {
    const { result } = setup({
      managedOtlpServiceUrl: '   ',
    });

    expect(findEndpoint(result, 'elasticsearch')?.usesManagedInput).toBe(false);
  });

  it('reports the Prometheus endpoint as direct when managed PRW is disabled', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      managedOtlpPrwEndpointEnabled: false,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'prometheus')?.usesManagedInput).toBe(false);
  });

  it('labels the managed Elasticsearch-compatible endpoint as Elasticsearch when the managed OTLP URL is configured', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: false,
      elasticsearchUrl: 'https://es.example.com',
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'elasticsearch')?.label).toBe('Elasticsearch');
  });

  it('builds the managed Elasticsearch-compatible URL from the managed OTLP URL when the managed service is available', () => {
    const { result } = setup({
      isServerless: false,
      isManagedOtlpServiceAvailable: true,
      elasticsearchUrl: 'https://es.example.com',
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'elasticsearch')?.url).toBe('https://otlp.example.com:443/_es');
  });

  it('labels the managed Elasticsearch-compatible endpoint as Elasticsearch', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      elasticsearchUrl: 'https://es.example.com',
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'elasticsearch')?.label).toBe('Elasticsearch');
  });

  it('falls back to the Elasticsearch URL when the managed OTLP URL is blank on Serverless', () => {
    const { result } = setup({
      isServerless: true,
      elasticsearchUrl: 'https://es.example.com',
      managedOtlpServiceUrl: '   ',
    });

    expect(findEndpoint(result, 'elasticsearch')?.url).toBe('https://es.example.com');
  });

  it('uses the on-prem Elasticsearch URL resolved server-side for Prometheus', () => {
    const { result } = setup({
      isServerless: false,
      elasticsearchUrl: 'https://es.onprem.local:9200',
    });

    expect(findEndpoint(result, 'prometheus')?.url).toBe(
      'https://es.onprem.local:9200/_prometheus/api/v1/write'
    );
  });

  it('falls back to the Elasticsearch OTLP endpoint when the managed service is unavailable', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: false,
      elasticsearchUrl: 'https://es.onprem.local:9200',
    });

    expect(findEndpoint(result, 'opentelemetry')?.url).toBe('https://es.onprem.local:9200/_otlp');
  });

  it('exposes the OpenTelemetry endpoint with the managed OTLP URL when available', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'opentelemetry')?.url).toBe('https://otlp.example.com:443');
  });

  it('builds the managed Prometheus URL from the managed OTLP URL on Serverless', () => {
    const { result } = setup({
      isServerless: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'prometheus')?.url).toBe(
      'https://otlp.example.com:443/sources/prometheus-remote-write/_default_/api/v1/write'
    );
  });

  it('uses the ES-native Prometheus URL on ECH when the managed OTLP PRW endpoint is disabled', () => {
    const { result } = setup({
      isServerless: false,
      isManagedOtlpServiceAvailable: true,
      managedOtlpPrwEndpointEnabled: false,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
      elasticsearchUrl: 'https://es.cloud.example.com',
    });

    expect(findEndpoint(result, 'prometheus')?.url).toBe(
      'https://es.cloud.example.com/_prometheus/api/v1/write'
    );
  });

  it('builds the managed Prometheus URL on ECH when the managed OTLP PRW endpoint is enabled', () => {
    const { result } = setup({
      isServerless: false,
      managedOtlpPrwEndpointEnabled: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
      elasticsearchUrl: 'https://es.cloud.example.com',
    });

    expect(findEndpoint(result, 'prometheus')?.url).toBe(
      'https://otlp.example.com:443/sources/prometheus-remote-write/_default_/api/v1/write'
    );
  });

  it('reports loading while the request is in flight', () => {
    const { result } = setup({ status: FETCH_STATUS.LOADING });

    expect(result.current.isLoading).toBe(true);
  });

  it('reports a 403 as missing privileges rather than a failed request', () => {
    const { result } = setup({ status: FETCH_STATUS.FAILURE, errorStatusCode: 403 });

    expect(result.current.isForbidden).toBe(true);
    expect(result.current.isError).toBe(false);
  });

  it('reports other failures as a failed request', () => {
    const { result } = setup({ status: FETCH_STATUS.FAILURE, errorStatusCode: 500 });

    expect(result.current.isError).toBe(true);
    expect(result.current.isForbidden).toBe(false);
  });

  it('resolves Supabase for the OpenTelemetry tab and both vendors for the popover when managed OTLP is available', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(
      findEndpoint(result, 'opentelemetry')?.additionalEndpoints.map((endpoint) => endpoint.id)
    ).toEqual(['supabase']);
    expect(result.current.popoverEndpoints.map((endpoint) => endpoint.id)).toEqual([
      'supabase',
      'vercel',
    ]);
  });

  it('resolves vendor endpoint URLs from the managed OTLP URL', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'opentelemetry')?.additionalEndpoints[0]).toEqual({
      id: 'supabase',
      cardTitle: 'Supabase',
      fieldLabel: 'Supabase logs endpoint',
      logo: 'supabase',
      url: 'https://otlp.example.com:443/sources/supabase/_default_/v1/logs',
    });
  });

  it('resolves no vendor endpoints when the managed OTLP service is unavailable', () => {
    const { result } = setup({ managedOtlpServiceUrl: 'https://otlp.example.com:443' });

    expect(findEndpoint(result, 'opentelemetry')?.additionalEndpoints).toEqual([]);
    expect(result.current.popoverEndpoints).toEqual([]);
  });

  it('resolves no vendor endpoints for the Prometheus and Elasticsearch tabs', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
    });

    expect(findEndpoint(result, 'prometheus')?.additionalEndpoints).toEqual([]);
    expect(findEndpoint(result, 'elasticsearch')?.additionalEndpoints).toEqual([]);
  });

  it('hides vendor endpoints when the vendor endpoints flag is disabled', () => {
    const { result } = setup({
      isManagedOtlpServiceAvailable: true,
      managedOtlpServiceUrl: 'https://otlp.example.com:443',
      vendorEndpointsEnabled: false,
    });

    expect(findEndpoint(result, 'opentelemetry')?.additionalEndpoints).toEqual([]);
    expect(result.current.popoverEndpoints).toEqual([]);
  });
});

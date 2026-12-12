/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import type { StatefulSearchBarProps } from '@kbn/unified-search-plugin/public';
import type { ApplicationNetworkResponse } from '../../../common/types/network';
import { useEnvironment } from '../../hooks/use_environment';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { NetworkTab } from './network_tab';

jest.mock('@kbn/server-route-repository-client');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_environment');
jest.mock('../../hooks/use_time_range', () => {
  return {
    ...jest.requireActual('../../hooks/use_time_range'),
    useTimeRange: jest.fn(),
  };
});

const NETWORK_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/network';

const RESPONSE: ApplicationNetworkResponse = {
  serviceName: 'shop',
  httpRequests: [
    {
      method: 'POST',
      url: 'https://shop.example.com/api/checkout',
      count: 1,
      p95Ms: 50,
      failedCount: 1,
      failedRatio: 1,
      slowestRequest: {
        traceId: 'a'.repeat(32),
        startTime: '2021-01-18T12:32:30.000Z',
        durationMs: 50,
        backendSpanCount: 2,
        openableInApm: true,
        traceIndices: null,
      },
      slowestFailedRequest: {
        traceId: 'a'.repeat(32),
        startTime: '2021-01-18T12:32:30.000Z',
        durationMs: 50,
        backendSpanCount: 2,
        openableInApm: true,
        traceIndices: null,
      },
    },
  ],
  slowestResources: [
    {
      url: 'https://shop.example.com/static/app.js',
      initiatorType: 'script',
      renderBlocking: true,
      count: 2,
      p75Ms: 1800,
      transferSizeP75Bytes: 120000,
    },
    {
      url: 'https://shop.example.com/static/style.css',
      initiatorType: 'link',
      renderBlocking: false,
      count: 1,
      p75Ms: 900,
      transferSizeP75Bytes: 20000,
    },
    {
      url: 'https://cdn.example.net/widget.js',
      initiatorType: 'script',
      renderBlocking: false,
      count: 1,
      p75Ms: 300,
      transferSizeP75Bytes: 9000,
    },
  ],
  environments: ['production'],
};

const timeRange = { rangeFrom: '2021-01-18T12:00:00.000Z', rangeTo: '2021-01-18T13:00:00.000Z' };
const fetch = jest.fn();
const EmbeddableComponent = jest.fn((_props: { lastReloadRequestTime?: number }) => (
  <div data-test-subj="lensEmbeddable" />
));
const SearchBar = jest.fn((_props: Partial<StatefulSearchBarProps>) => null);

const mockKibanaServices = (services: object = {}) => {
  jest.mocked(useKibanaServices).mockReturnValue({
    http: {},
    uiSettings: createUiSettingsMock(),
    application: {
      capabilities: { apm: { show: true } },
      getUrlForApp: (_appId: string, { path }: { path: string }) => `/app/apm${path}`,
    },
    unifiedSearch: { ui: { SearchBar } },
    share: { url: { locators: { get: () => undefined } } },
    ...services,
  } as unknown as ReturnType<typeof useKibanaServices>);
};

beforeEach(() => {
  jest.clearAllMocks();
  fetch.mockResolvedValue(RESPONSE);
  jest
    .mocked(createRepositoryClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof createRepositoryClient>);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: undefined, setEnvironment: jest.fn() });
  jest
    .mocked(useTimeRange)
    .mockReturnValue({ timeRange, isTimeRangeInUrl: true, setTimeRange: jest.fn() });
  mockKibanaServices();
});

describe('NetworkTab', () => {
  it('asks for the requests and resources of the application in the time range', async () => {
    render(<NetworkTab serviceName="shop" />, { wrapper: EuiProvider });

    await waitFor(() => {
      return expect(fetch).toHaveBeenCalledWith(
        NETWORK_ENDPOINT,
        expect.objectContaining({
          params: {
            path: { serviceName: 'shop' },
            query: { start: timeRange.rangeFrom, end: timeRange.rangeTo },
          },
        })
      );
    });
  });

  it('shows the requests and the resources, with the host of resources from other origins', async () => {
    render(<NetworkTab serviceName="shop" />, { wrapper: EuiProvider });

    expect(await screen.findByText('https://shop.example.com/api/checkout')).toBeInTheDocument();
    expect(screen.getByText('https://shop.example.com/static/app.js')).toBeInTheDocument();
    expect(screen.getByText('https://cdn.example.net/widget.js')).toBeInTheDocument();
    expect(screen.getAllByTestId('digitalExperienceNetworkRenderBlocking')).toHaveLength(1);
  });

  it('links the slowest and the slowest failed request of a group to their traces in APM', async () => {
    render(<NetworkTab serviceName="shop" />, { wrapper: EuiProvider });

    const trace = `/app/apm/link-to/trace/${'a'.repeat(32)}`;
    const slowest = await screen.findByTestId('digitalExperienceNetworkSlowestTraceLink');
    expect(slowest.getAttribute('href')).toContain(trace);
    expect(
      screen.getByTestId('digitalExperienceNetworkFailedTraceLink').getAttribute('href')
    ).toContain(trace);
  });

  it('charts the requests over time above the tables, and reloads the chart on Refresh', async () => {
    mockKibanaServices({ lens: { EmbeddableComponent } });
    render(<NetworkTab serviceName="shop" />, { wrapper: EuiProvider });

    expect(await screen.findByTestId('digitalExperienceNetworkTrends')).toBeInTheDocument();
    expect(EmbeddableComponent.mock.calls.at(-1)?.[0].lastReloadRequestTime).toBeUndefined();

    // The picker submits the range it has, as when Refresh is clicked.
    act(() => {
      SearchBar.mock.calls
        .at(-1)?.[0]
        .onQuerySubmit?.(
          { dateRange: { from: timeRange.rangeFrom, to: timeRange.rangeTo } },
          false
        );
    });

    await waitFor(() => {
      expect(EmbeddableComponent.mock.calls.at(-1)?.[0].lastReloadRequestTime).toEqual(
        expect.any(Number)
      );
    });
  });

  it('shows the error with a retry that loads the requests again', async () => {
    fetch.mockRejectedValueOnce(new Error('Could not load.'));
    render(<NetworkTab serviceName="shop" />, { wrapper: EuiProvider });

    expect(await screen.findByTestId('digitalExperienceNetworkError')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceNetworkRetry'));

    expect(await screen.findByText('https://shop.example.com/static/app.js')).toBeInTheDocument();
  });
});

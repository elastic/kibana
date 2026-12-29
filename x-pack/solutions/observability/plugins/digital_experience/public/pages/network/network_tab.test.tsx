/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import type { StatefulSearchBarProps } from '@kbn/unified-search-plugin/public';
import { encodeOverviewFilters, readOverviewFilters } from '../../../common/overview_filters_param';
import { decodeTabFacets } from '../../../common/tab_facets';
import type { ApplicationNetworkResponse } from '../../../common/types/network';
import { LOCAL_INDICES } from '../../../common/indices';
import { useEnvironment } from '../../hooks/use_environment';
import { useIndices } from '../../hooks/use_indices';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { renderApplicationTab } from '../../test_utils/render_application_tab';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { NetworkTab } from './network_tab';

jest.mock('@kbn/server-route-repository-client');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_environment');
// The trace links read whether cross-project search is on; the count of route calls is the tab's.
jest.mock('../../hooks/use_indices');
jest.mock('../../hooks/use_time_range', () => {
  return {
    ...jest.requireActual('../../hooks/use_time_range'),
    useTimeRange: jest.fn(),
  };
});

const NETWORK_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/network';

const RESPONSE: ApplicationNetworkResponse = {
  serviceName: 'shop',
  filterOptions: {
    browser: [{ key: 'Chrome', count: 1 }],
    method: [{ key: 'POST', count: 1 }],
    statusCode: [{ key: '500', count: 1 }],
    domain: [{ key: 'shop.example.com', count: 1 }],
    requestUrl: [{ key: 'https://shop.example.com/api/checkout', count: 1 }],
    os: [],
    country: [],
  },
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
const EmbeddableComponent = jest.fn(
  (_props: { lastReloadRequestTime?: number; attributes?: object }) => (
    <div data-test-subj="lensEmbeddable" />
  )
);
const SearchBar = jest.fn((_props: Partial<StatefulSearchBarProps>) => null);

const mockKibanaServices = (services: object = {}) => {
  jest.mocked(useKibanaServices).mockReturnValue({
    http: {},
    notifications: { toasts: { addWarning: jest.fn() } },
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
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  jest.clearAllMocks();
  fetch.mockImplementation(async (endpoint: string) =>
    endpoint.endsWith('/coverage') ? [] : RESPONSE
  );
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

const renderNetwork = (search = '') =>
  renderApplicationTab(<NetworkTab serviceName="shop" />, `/shop/network?source=otel${search}`);

describe('NetworkTab', () => {
  it('prioritizes status and domain, keeping request URLs in All filters', async () => {
    renderNetwork();
    await screen.findByText('https://shop.example.com/api/checkout');
    expect(
      screen
        .getAllByTestId(/^digitalExperienceNetworkFilter-\w+$/)
        .map((button) => button.getAttribute('data-test-subj'))
    ).toEqual([
      'digitalExperienceNetworkFilter-statusCode',
      'digitalExperienceNetworkFilter-domain',
      'digitalExperienceNetworkFilter-method',
      'digitalExperienceNetworkFilter-browser',
    ]);
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkAllFilters'));
    expect(
      await screen.findByTestId('digitalExperienceNetworkFiltersFlyout-requestUrl')
    ).toBeInTheDocument();
  });

  it('keeps the restored push flyout open after applying shared and request filters together', async () => {
    const mode = 'xpack.digitalExperience.overview.filtersFlyoutType';
    const open = 'xpack.digitalExperience.filtersFlyoutPushOpen';
    const autoApply = 'xpack.digitalExperience.filtersAutoApply';
    localStorage.setItem(mode, JSON.stringify('push'));
    localStorage.setItem(autoApply, 'false');
    sessionStorage.setItem(open, 'true');
    try {
      const history = renderNetwork();
      const flyout = 'digitalExperienceNetworkFiltersFlyout';
      fireEvent.click(await screen.findByTestId(`${flyout}-browserOption-Chrome`));
      expect(screen.getByTestId('digitalExperienceNetworkFiltersAutoApply')).not.toBeChecked();
      fireEvent.click(screen.getByTestId(`${flyout}-statusCodeOption-500`));
      expect(fetch).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByTestId('digitalExperienceNetworkFiltersApply'));
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
      expect(screen.getByTestId(flyout)).toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceNetworkFiltersApply')).toBeDisabled();
      expect(screen.getByTestId(`${flyout}-statusCodeOption-500`)).toBeChecked();
      expect(screen.queryByTestId('digitalExperienceNetworkFilter-method')).not.toBeInTheDocument();
      expect(screen.queryByTestId('digitalExperienceNetworkAllFilters')).not.toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceNetworkPill-statusCode')).toHaveTextContent(
        '500'
      );
      const panel = screen.getByTestId(flyout);
      expect(panel).toContainElement(screen.getByTestId('digitalExperienceNetworkSavedViews'));
      expect(panel).toContainElement(screen.getByTestId('digitalExperienceEnvironmentFilter'));
      expect(panel).not.toContainElement(
        screen.getByTestId('digitalExperienceNetworkPill-statusCode')
      );
      const query = Object.fromEntries(new URLSearchParams(history.location.search));
      expect(readOverviewFilters(query.filters)).toEqual({
        browser: [{ value: 'Chrome', exclude: false }],
      });
      expect(decodeTabFacets('network', query.networkFacets)).toEqual({
        statusCode: [{ value: '500', exclude: false }],
      });
    } finally {
      localStorage.removeItem(mode);
      localStorage.removeItem(autoApply);
      sessionStorage.removeItem(open);
    }
  });

  it('keeps unselected options available for a second pick while counts refresh', async () => {
    fetch.mockResolvedValueOnce({
      ...RESPONSE,
      filterOptions: {
        ...RESPONSE.filterOptions,
        method: [
          { key: 'POST', count: 4 },
          { key: 'GET', count: 2 },
        ],
      },
    });
    renderNetwork();
    await screen.findByText('https://shop.example.com/api/checkout');
    fetch.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkFilter-method'));
    fireEvent.click(await screen.findByTestId('digitalExperienceNetworkFilter-methodOption-POST'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    expect(
      screen.getByTestId('digitalExperienceNetworkFilter-methodOption-GET')
    ).toHaveAccessibleName('GET');
  });

  it('keeps HTTP filters aligned between requests and trends and preserves unrelated Overview state', async () => {
    mockKibanaServices({ lens: { EmbeddableComponent } });
    const browser = [{ value: 'Chrome', exclude: false }];
    const pageUrl = [{ value: '/checkout', exclude: false }];
    // The HTTP spans carry no app version, and the Network API rejects it
    const appVersion = [{ value: '1.1.0', exclude: false }];
    const search = new URLSearchParams({
      filters: encodeOverviewFilters({ browser, pageUrl, appVersion }) ?? '',
      kuery: 'custom: true',
    });
    const history = renderNetwork(`&${search}`);
    await screen.findByText('https://shop.example.com/api/checkout');
    expect(screen.getByTestId('digitalExperienceNetworkSavedViews')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceNetworkPill-browser')).toHaveTextContent('Chrome');
    expect(screen.queryByTestId('digitalExperienceNetworkPill-pageUrl')).not.toBeInTheDocument();
    // The page filter stays in the URL, and the tab says it narrows nothing here
    expect(screen.getByTestId('digitalExperienceTabUnappliedPageFilters')).toHaveTextContent(
      'The filter Page set on the Overview does not apply to this tab.'
    );
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkFilter-method'));
    fireEvent.click(await screen.findByTestId('digitalExperienceNetworkFilter-methodOption-POST'));
    const query = Object.fromEntries(new URLSearchParams(history.location.search));
    expect(decodeTabFacets('network', query.networkFacets)).toEqual({
      method: [{ value: 'POST', exclude: false }],
    });
    await waitFor(() =>
      expect(fetch.mock.calls.at(-1)?.[1].params.query).toEqual({
        start: timeRange.rangeFrom,
        end: timeRange.rangeTo,
        filters: encodeOverviewFilters({ browser }),
        networkFacets: query.networkFacets,
      })
    );
    const chart = JSON.stringify(EmbeddableComponent.mock.calls.at(-1)?.[0].attributes);
    expect(chart).toContain('POST');
    expect(chart).toContain('Chrome');
    expect(chart).not.toContain('/checkout');
    expect(screen.getByTestId('digitalExperienceNetworkRequestFilterNote')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceNetworkClearFilters'));
    const cleared = Object.fromEntries(new URLSearchParams(history.location.search));
    expect(cleared.networkFacets).toBeUndefined();
    // The filters the tab doesn't apply stay for the Overview
    expect(readOverviewFilters(cleared.filters)).toEqual({ pageUrl, appVersion });
    expect(cleared.kuery).toBe('custom: true');
  });

  it('asks for the requests and resources of the application in the time range', async () => {
    renderNetwork();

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
    renderNetwork();

    expect(await screen.findByText('https://shop.example.com/api/checkout')).toBeInTheDocument();
    expect(screen.getByText('https://shop.example.com/static/app.js')).toBeInTheDocument();
    expect(screen.getByText('https://cdn.example.net/widget.js')).toBeInTheDocument();
    expect(screen.getAllByTestId('digitalExperienceNetworkRenderBlocking')).toHaveLength(1);
  });

  it('links the slowest and the slowest failed request of a group to their traces in APM', async () => {
    renderNetwork();

    const trace = `/app/apm/link-to/trace/${'a'.repeat(32)}`;
    fireEvent.click(await screen.findByTestId('digitalExperienceNetworkTraceMenuButton'));
    const slowest = await screen.findByTestId('digitalExperienceNetworkSlowestTraceLink');
    expect(slowest.getAttribute('href')).toContain(trace);
    expect(
      screen.getByTestId('digitalExperienceNetworkFailedTraceLink').getAttribute('href')
    ).toContain(trace);
  });

  it('charts the requests over time above the tables, and reloads the chart on Refresh', async () => {
    mockKibanaServices({ lens: { EmbeddableComponent } });
    renderNetwork();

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
    renderNetwork();

    expect(await screen.findByTestId('digitalExperienceNetworkError')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceNetworkRetry'));

    expect(await screen.findByText('https://shop.example.com/static/app.js')).toBeInTheDocument();
  });
});

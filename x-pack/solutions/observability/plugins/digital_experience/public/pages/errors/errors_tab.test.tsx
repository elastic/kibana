/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { StatefulSearchBarProps } from '@kbn/unified-search-plugin/public';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import { LOCAL_INDICES } from '../../../common/indices';
import type { OverviewFilters } from '../../../common/overview_filters';
import { encodeOverviewFilters, readOverviewFilters } from '../../../common/overview_filters_param';
import { decodeTabFacets } from '../../../common/tab_facets';
import type { ApplicationErrorsResponse } from '../../../common/types/errors';
import { useEnvironment } from '../../hooks/use_environment';
import { useIndices } from '../../hooks/use_indices';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { renderApplicationTab } from '../../test_utils/render_application_tab';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { ErrorsTab } from './errors_tab';

jest.mock('@kbn/server-route-repository-client');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_environment');
jest.mock('../../hooks/use_indices');
jest.mock('../../hooks/use_time_range', () => {
  return {
    ...jest.requireActual('../../hooks/use_time_range'),
    useTimeRange: jest.fn(),
  };
});

const ERRORS_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/errors';

const RESPONSE: ApplicationErrorsResponse = {
  serviceName: 'shop',
  errors: [
    {
      fingerprint: 'fingerprint-type-error',
      type: 'TypeError',
      stacktrace: 'TypeError: x is undefined\n    at app.js:1:1',
      message: 'x is undefined',
      count: 2,
      lastSeen: '2021-01-18T12:30:00.000Z',
      histogram: [0, 2],
    },
  ],
  hasMoreErrors: false,
  filterOptions: {
    errorType: [{ key: 'TypeError', count: 2 }],
    browser: [{ key: 'Chrome', count: 2 }],
    country: [],
    os: [],
    device: [],
    appVersion: [{ key: '1.0', count: 2 }],
    pageUrl: [],
  },
  environments: ['production'],
  histogramRange: { start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' },
};

const timeRange = { rangeFrom: '2021-01-18T12:00:00.000Z', rangeTo: '2021-01-18T13:00:00.000Z' };
const fetch = jest.fn();
let searchBar: StatefulSearchBarProps | undefined;

const renderErrors = ({
  filters = {},
  kuery,
}: {
  filters?: OverviewFilters;
  kuery?: string;
} = {}) => {
  const encoded = encodeOverviewFilters(filters);
  const params = new URLSearchParams({ source: 'otel' });
  if (encoded) params.set('filters', encoded);
  if (kuery) params.set('kuery', kuery);
  return renderApplicationTab(<ErrorsTab serviceName="shop" />, `/shop/errors?${params}`);
};

beforeEach(() => {
  jest.clearAllMocks();
  fetch.mockResolvedValue(RESPONSE);
  searchBar = undefined;
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  jest
    .mocked(createRepositoryClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof createRepositoryClient>);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
  jest
    .mocked(useTimeRange)
    .mockReturnValue({ timeRange, isTimeRangeInUrl: true, setTimeRange: jest.fn() });
  jest.mocked(useKibanaServices).mockReturnValue({
    http: {},
    notifications: { toasts: { addWarning: jest.fn() } },
    data: { dataViews: { create: jest.fn().mockResolvedValue(undefined) } },
    uiSettings: createUiSettingsMock(),
    unifiedSearch: {
      ui: {
        SearchBar: (props: StatefulSearchBarProps) => {
          if (props.showQueryInput) searchBar = props;
          return null;
        },
      },
    },
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('ErrorsTab', () => {
  it('asks for the errors of the application in the time range and environment', async () => {
    renderErrors();

    await waitFor(() => {
      return expect(fetch).toHaveBeenCalledWith(
        ERRORS_ENDPOINT,
        expect.objectContaining({
          params: {
            path: { serviceName: 'shop' },
            query: {
              start: timeRange.rangeFrom,
              end: timeRange.rangeTo,
              environment: 'production',
              includeFilterOptions: 'true',
            },
          },
        })
      );
    });
  });

  it('asks for the errors of the filters, the page included, and the KQL query, without the URL text', async () => {
    renderErrors({
      filters: {
        browser: [
          { value: 'Chrome', exclude: false },
          { value: 'Safari', exclude: true },
        ],
        pageUrl: [{ value: '/products/{slug}', exclude: false }],
        pageContains: [{ value: 'cart', exclude: false }],
      },
      kuery: 'user_agent.name: Chrome',
    });
    await waitFor(() => {
      return expect(fetch).toHaveBeenCalledWith(
        ERRORS_ENDPOINT,
        expect.objectContaining({
          params: {
            path: { serviceName: 'shop' },
            query: {
              start: timeRange.rangeFrom,
              end: timeRange.rangeTo,
              environment: 'production',
              includeFilterOptions: 'true',
              filters: encodeOverviewFilters({
                browser: [
                  { value: 'Chrome', exclude: false },
                  { value: 'Safari', exclude: true },
                ],
                pageUrl: [{ value: '/products/{slug}', exclude: false }],
              }),
              kuery: 'user_agent.name: Chrome',
            },
          },
        })
      );
    });
  });

  it('shows what narrows the errors, so it can be removed, but not the URL text, which does not', async () => {
    const history = renderErrors({
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        pageUrl: [{ value: '/products/{slug}', exclude: false }],
        pageContains: [{ value: 'cart', exclude: false }],
      },
      kuery: 'user_agent.name: Chrome',
    });
    expect(await screen.findByTestId('digitalExperienceErrorsPill-browser')).toHaveTextContent(
      'Chrome'
    );
    expect(screen.getByTestId('digitalExperienceErrorsPill-pageUrl')).toHaveTextContent(
      '/products/{slug}'
    );
    expect(
      screen.queryByTestId('digitalExperienceErrorsPill-pageContains')
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(searchBar?.query).toMatchObject({ query: 'user_agent.name: Chrome' })
    );

    // Clears what shows, and leaves the URL text, which the Overview shows.
    fireEvent.click(screen.getByTestId('digitalExperienceErrorsClearFilters'));
    const query = new URLSearchParams(history.location.search);
    expect(readOverviewFilters(query.get('filters') ?? undefined)).toEqual({
      pageContains: [{ value: 'cart', exclude: false }],
    });
    expect(query.get('kuery')).toBe('user_agent.name: Chrome');
  });

  it('clears the KQL query from the tab, as it is the only thing that narrows the errors', async () => {
    const history = renderErrors({ kuery: 'user_agent.name: Chrome' });
    await waitFor(() =>
      expect(searchBar?.query).toMatchObject({ query: 'user_agent.name: Chrome' })
    );
    act(() =>
      searchBar?.onQuerySubmit?.(
        {
          dateRange: { from: timeRange.rangeFrom, to: timeRange.rangeTo },
          query: { language: 'kuery', query: '' },
        },
        true
      )
    );
    expect(history.location.search).toBe('?source=otel');
  });

  it('applies error types and shared filters in one URL update', async () => {
    const history = renderErrors();
    await screen.findByText('TypeError');
    expect(screen.getByTestId('digitalExperienceErrorsSavedViews')).toBeInTheDocument();
    expect(
      screen
        .getAllByTestId(/^digitalExperienceErrorsFilter-\w+$/)
        .map((button) => button.getAttribute('data-test-subj'))
    ).toEqual([
      'digitalExperienceErrorsFilter-errorType',
      'digitalExperienceErrorsFilter-appVersion',
      'digitalExperienceErrorsFilter-browser',
    ]);
    fireEvent.click(screen.getByTestId('digitalExperienceErrorsAllFilters'));
    fireEvent.click(
      await screen.findByTestId('digitalExperienceErrorsFiltersFlyout-browserOption-Chrome')
    );
    fireEvent.click(
      screen.getByTestId('digitalExperienceErrorsFiltersFlyout-errorTypeOption-TypeError-exclude')
    );
    expect(history.length).toBe(1);
    fireEvent.click(screen.getByTestId('digitalExperienceErrorsFiltersApply'));
    expect(history.length).toBe(2);
    const query = Object.fromEntries(new URLSearchParams(history.location.search));
    expect(decodeTabFacets('errors', query.errorFacets)).toEqual({
      errorType: [{ value: 'TypeError', exclude: true }],
    });
    expect(readOverviewFilters(query.filters)).toEqual({
      browser: [{ value: 'Chrome', exclude: false }],
    });
    await waitFor(() =>
      expect(fetch.mock.calls.at(-1)?.[1].params.query).toMatchObject({
        errorFacets: query.errorFacets,
        filters: query.filters,
      })
    );
  });

  it('shows no pills while none narrows the errors', async () => {
    renderErrors();

    expect(await screen.findByText('TypeError')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceErrorsPills')).not.toBeInTheDocument();
    await waitFor(() => expect(searchBar?.query).toMatchObject({ query: '' }));
  });

  it('lists the error groups', async () => {
    renderErrors();

    expect(await screen.findByText('TypeError')).toBeInTheDocument();
    expect(screen.getByText('x is undefined')).toBeInTheDocument();
  });

  it('shows the error with a retry that loads the errors again', async () => {
    fetch.mockRejectedValueOnce(new Error('Could not load.'));
    renderErrors();

    expect(await screen.findByTestId('digitalExperienceErrorsError')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceErrorsRetry'));

    expect(await screen.findByText('TypeError')).toBeInTheDocument();
  });
});

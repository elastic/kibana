/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import type { OverviewFilters } from '../../../common/overview_filters';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import type { ApplicationErrorsResponse } from '../../../common/types/errors';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useEnvironment } from '../../hooks/use_environment';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../hooks/use_overview_filters';
import { useOverviewKuery, useOverviewSearchParams } from '../../hooks/use_overview_search';
import { useTimeRange } from '../../hooks/use_time_range';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { ErrorsTab } from './errors_tab';

jest.mock('@kbn/server-route-repository-client');
jest.mock('../../hooks/use_application_links');
jest.mock('../../hooks/use_trace_href', () => ({
  useTraceHref: () => (traceId: string | null) => (traceId ? `/trace/${traceId}` : undefined),
}));
jest.mock('../../hooks/use_digital_experience_params', () => ({
  useDigitalExperienceParams: () => {
    const { useLocation: useTestLocation } = jest.requireActual('react-router-dom');
    return { query: Object.fromEntries(new URLSearchParams(useTestLocation().search)) };
  },
}));
jest.mock('./components/error_timeline', () => ({
  ErrorTimeline: () => <div>Occurrence history</div>,
}));
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_environment');
jest.mock('../../hooks/use_overview_filters');
jest.mock('../../hooks/use_overview_search');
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
  environments: ['production'],
  histogramRange: { start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' },
};

const timeRange = { rangeFrom: '2021-01-18T12:00:00.000Z', rangeTo: '2021-01-18T13:00:00.000Z' };
const fetch = jest.fn();
const setFilter = jest.fn();
const setFilters = jest.fn();
const setKuery = jest.fn();

/** The Overview's filters and KQL query in the URL, as the hooks return them. */
const mockSearch = ({
  filters = {},
  kuery,
}: {
  filters?: OverviewFilters;
  kuery?: string;
} = {}) => {
  const encoded = encodeOverviewFilters(filters);
  const params = encoded ? { filters: encoded } : {};
  jest.mocked(useOverviewSearchParams).mockReturnValue(kuery ? { ...params, kuery } : params);
  jest.mocked(useOverviewKuery).mockReturnValue({ kuery, setKuery });
  jest.mocked(useOverviewFilters).mockReturnValue({
    filters,
    params,
    setFilter,
    setFilters,
    clearFilters: jest.fn(),
    hasActiveFilters: Object.keys(filters).length > 0,
  });
};

const Providers = ({ children, search = '' }: { children: React.ReactNode; search?: string }) => {
  return (
    <I18nProvider>
      <MemoryRouter initialEntries={[`/shop/errors${search}`]}>
        <EuiProvider>{children}</EuiProvider>
      </MemoryRouter>
    </I18nProvider>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useApplicationLinks).mockReturnValue({
    sessionHref: (id: string) => `/sessions/${id}`,
  } as ReturnType<typeof useApplicationLinks>);
  fetch.mockReset().mockResolvedValue(RESPONSE);
  mockSearch();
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
    uiSettings: createUiSettingsMock(),
    unifiedSearch: {
      ui: {
        SearchBar: () => {
          return null;
        },
      },
    },
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('ErrorsTab', () => {
  it('asks for the errors of the application in the time range and environment', async () => {
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });

    await waitFor(() => {
      return expect(fetch).toHaveBeenCalledWith(
        ERRORS_ENDPOINT,
        expect.objectContaining({
          params: {
            path: { serviceName: 'shop' },
            query: {
              includeImpact: true,
              start: timeRange.rangeFrom,
              end: timeRange.rangeTo,
              environment: 'production',
            },
          },
        })
      );
    });
  });

  it('asks for the errors of the filters, the page included, and the KQL query, without the URL text', async () => {
    mockSearch({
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
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });

    await waitFor(() => {
      return expect(fetch).toHaveBeenCalledWith(
        ERRORS_ENDPOINT,
        expect.objectContaining({
          params: {
            path: { serviceName: 'shop' },
            query: {
              includeImpact: true,
              start: timeRange.rangeFrom,
              end: timeRange.rangeTo,
              environment: 'production',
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
    mockSearch({
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        pageUrl: [{ value: '/products/{slug}', exclude: false }],
        pageContains: [{ value: 'cart', exclude: false }],
      },
      kuery: 'user_agent.name: Chrome',
    });
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });

    expect(await screen.findByTestId('digitalExperienceOverviewPill-browser-Chrome')).toBeVisible();
    expect(
      screen.getByTestId('digitalExperienceOverviewPill-pageUrl-/products/{slug}')
    ).toBeVisible();
    expect(
      screen.queryByTestId('digitalExperienceOverviewPill-pageContains-cart')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceErrorsKuery')).toHaveTextContent(
      'user_agent.name: Chrome'
    );

    // Clears what shows, and leaves the URL text, which the Overview shows.
    fireEvent.click(screen.getByTestId('digitalExperienceOverviewClearFilters'));
    expect(setFilters).toHaveBeenCalledWith({ browser: [], pageUrl: [] });
  });

  it('clears the KQL query from the tab, as it is the only thing that narrows the errors', async () => {
    mockSearch({ kuery: 'user_agent.name: Chrome' });
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });

    expect(await screen.findByTestId('digitalExperienceErrorsKuery')).toHaveTextContent(
      'user_agent.name: Chrome'
    );
    fireEvent.click(screen.getByTestId('digitalExperienceErrorsKueryClear'));

    expect(setKuery).toHaveBeenCalledWith('');
    expect(setFilters).not.toHaveBeenCalled();
  });

  it('shows no filters while none narrows the errors', async () => {
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });

    expect(await screen.findByText('TypeError')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceOverviewPills')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceErrorsKuery')).not.toBeInTheDocument();
  });

  it('lists the error groups', async () => {
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });

    expect(await screen.findByText('TypeError')).toBeInTheDocument();
    expect(screen.getByText('x is undefined')).toBeInTheDocument();
  });

  it('only loads details on demand, using the same resolved range, KQL and environment', async () => {
    const range = { start: '2021-01-18T12:10:00.000Z', end: '2021-01-18T12:40:00.000Z' };
    mockSearch({ kuery: 'user_agent.name: Chrome' });
    fetch.mockResolvedValueOnce({ ...RESPONSE, histogramRange: range }).mockResolvedValueOnce({
      browsers: [{ name: 'Chrome', count: 1 }],
      sampleSessions: [
        { sessionId: 'session-a', browser: 'Chrome', lastSeen: range.start, count: 1 },
      ],
    });
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });
    const group = await screen.findByRole('button', { name: 'x is undefined' });
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(group);
    expect(await screen.findByRole('link', { name: 'session-a' })).toHaveAttribute(
      'href',
      '/sessions/session-a'
    );
    expect(screen.getByTestId('digitalExperienceErrorBrowsers')).toHaveTextContent('50%');
    expect(fetch).toHaveBeenLastCalledWith(
      `${ERRORS_ENDPOINT}/{fingerprint}`,
      expect.objectContaining({
        params: {
          path: { serviceName: 'shop', fingerprint: RESPONSE.errors[0].fingerprint },
          query: { ...range, environment: 'production', kuery: 'user_agent.name: Chrome' },
        },
      })
    );
  });

  it('keeps the stack trace available when the breakdown fails and retries only the details', async () => {
    fetch
      .mockResolvedValueOnce(RESPONSE)
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce({
        browsers: [{ name: 'Firefox', count: 2 }],
        sampleSessions: [],
      });
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });
    fireEvent.click(await screen.findByTestId('digitalExperienceError'));
    const retry = await screen.findByTestId('digitalExperienceErrorDetailsRetry');
    expect(screen.getByTestId('digitalExperienceErrorStacktrace')).toHaveTextContent('app.js:1:1');
    fireEvent.click(retry);
    expect(await screen.findByTestId('digitalExperienceErrorBrowsers')).toHaveTextContent(
      'Firefox'
    );
    expect(fetch.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      ERRORS_ENDPOINT,
      `${ERRORS_ENDPOINT}/{fingerprint}`,
      `${ERRORS_ENDPOINT}/{fingerprint}`,
    ]);
  });

  it('restores a linked group and removes only the group on close', async () => {
    const Location = () => <span data-test-subj="location">{useLocation().search}</span>;
    fetch
      .mockResolvedValueOnce(RESPONSE)
      .mockResolvedValueOnce({ browsers: [], sampleSessions: [] });
    render(
      <Providers search="?source=otel&errorGroup=fingerprint-type-error">
        <Location />
        <ErrorsTab serviceName="shop" />
      </Providers>
    );
    expect(await screen.findByTestId('digitalExperienceErrorFlyout')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Copy group link' })).toBeEnabled();
    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\?source=otel$/)
    );
  });

  it('navigates one occurrence at a time with the original search scope and opaque cursor', async () => {
    const latest = {
      cursor: 'abc',
      timestamp: RESPONSE.errors[0].lastSeen,
      type: 'TypeError',
      message: 'x is undefined',
      stacktrace: 'at app.js:1:1',
      browser: 'Firefox',
      sessionId: 's1',
      version: '1.2.0',
      traceId: 'abc123',
      hasPrevious: true,
      hasNext: false,
    };
    fetch
      .mockResolvedValueOnce(RESPONSE)
      .mockResolvedValueOnce({ browsers: [], sampleSessions: [] })
      .mockResolvedValueOnce({
        occurrence: latest,
        breadcrumbs: [{ kind: 'click', timestamp: '2021-01-18T12:29:59Z', label: '#pay' }],
      })
      .mockResolvedValueOnce({
        occurrence: {
          ...latest,
          cursor: 'def',
          browser: 'Chrome',
          traceId: null,
          sessionId: null,
          hasPrevious: false,
          hasNext: true,
        },
        breadcrumbs: [],
      });
    mockSearch({ kuery: 'service.version: "1.2.0"' });
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });
    fireEvent.click(await screen.findByTestId('digitalExperienceError'));
    fireEvent.click(screen.getByRole('tab', { name: 'Group overview' }));
    expect(fetch).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('tab', { name: 'Occurrences' }));
    expect(await screen.findByText('#pay')).toBeVisible();
    expect(screen.getByRole('link', { name: 'View trace' })).toHaveAttribute(
      'href',
      '/trace/abc123'
    );
    expect(screen.getByRole('button', { name: 'Next occurrence' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous occurrence' }));
    expect(await screen.findByText('Chrome')).toBeVisible();
    expect(screen.queryByText('#pay')).toBeNull();
    expect(screen.queryByRole('link', { name: 'View trace' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Previous occurrence' })).toBeDisabled();
    expect(fetch).toHaveBeenLastCalledWith(
      `${ERRORS_ENDPOINT}/{fingerprint}/occurrence`,
      expect.objectContaining({
        params: {
          path: { serviceName: 'shop', fingerprint: RESPONSE.errors[0].fingerprint },
          query: {
            ...RESPONSE.histogramRange,
            environment: 'production',
            kuery: 'service.version: "1.2.0"',
            direction: 'previous',
            cursor: 'abc',
          },
        },
      })
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Group overview' }));
    expect(screen.getByText('Chrome')).not.toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'Occurrences' }));
    expect(screen.getByText('Chrome')).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('shows the error with a retry that loads the errors again', async () => {
    fetch.mockRejectedValueOnce(new Error('Could not load.'));
    render(<ErrorsTab serviceName="shop" />, { wrapper: Providers });

    expect(await screen.findByTestId('digitalExperienceErrorsError')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceErrorsRetry'));

    expect(await screen.findByText('TypeError')).toBeInTheDocument();
  });
});

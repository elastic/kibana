/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { OTEL_TRACES_INDEX } from '../../../../common/otel_data';
import type { MobileNetworkResponse } from '../../../../common/types/network';
import { useEnvironment } from '../../../hooks/use_environment';
import { useIndices } from '../../../hooks/use_indices';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import type { MobileFilters } from '../../../../common/mobile/mobile_filters';
import { NetworkTrendsPanel } from '../../network/components/network_trends_panel';
import { MobileHostCoveragePanel } from './mobile_host_coverage_panel';
import { MobileToolbar, useMobileFilterState } from '../mobile_overview/mobile_toolbar';
import { useMobileRequestEnvironments } from './use_mobile_request_environments';
import { useMobileRequestFilterOptions } from './use_mobile_request_filter_options';
import { useMobileKuery } from '../mobile_overview/use_mobile_kuery';
import type { MobileKpisState } from '../mobile_overview/use_mobile_kpis';
import { MobileNetworkTab } from './mobile_network_tab';
import { SLOW_LOAD_DELAY_MS } from './slow_network_load_callout';
import {
  useMobileHostCoverage,
  type MobileHostCoverageState,
} from '../../../hooks/use_mobile_host_coverage';
import { useMobileNetwork, type MobileNetworkState } from './use_mobile_network';

jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_mobile_filters');
jest.mock('./use_mobile_request_filter_options');
jest.mock('./use_mobile_request_environments');
jest.mock('../mobile_overview/use_mobile_kuery');
jest.mock('../mobile_overview/use_mobile_filters_query', () => ({
  useMobileFiltersQuery: () => ({ toQuery: () => ({}), key: 'network-params' }),
}));
jest.mock('../../../hooks/use_indices');
jest.mock('./use_mobile_network');
jest.mock('../../../hooks/use_mobile_host_coverage');
jest.mock('../mobile_overview/mobile_toolbar', () => ({
  MobileToolbar: jest.fn(({ onRefresh }: { onRefresh: () => void }) => (
    <button type="button" onClick={onRefresh}>
      Refresh
    </button>
  )),
  useMobileFilterState: jest.fn(),
}));
jest.mock('../../network/components/network_trends_panel', () => ({
  NetworkTrendsPanel: jest.fn(() => <div data-test-subj="networkTrends" />),
}));
jest.mock('./endpoints_panel', () => ({
  EndpointsPanel: jest.fn(() => <div data-test-subj="endpointsPanel" />),
}));

jest.mock('./mobile_host_coverage_panel', () => ({
  MobileHostCoveragePanel: jest.fn(() => <div data-test-subj="hostCoveragePanel" />),
}));

jest.mock('./connections_panel', () => ({
  ConnectionsPanel: jest.fn(() => <div data-test-subj="connectionsPanel" />),
}));

const KPIS_STATE: MobileKpisState = {
  kpis: undefined,
  currentKpis: undefined,
  isLoading: false,
  error: undefined,
  refresh: jest.fn(),
};

const ENDPOINT = {
  method: 'GET',
  host: 'api.shop.test',
  endpoint: '/orders/{id}',
  count: 3,
  withOutcome: 3,
  p95Ms: 120,
  avgMs: 80,
  timeSpentMs: 240,
  clientErrors: 0,
  serverErrors: 0,
  networkFailures: 0,
  failureRate: 0,
  slowestRequest: null,
  slowestFailedRequest: null,
};

const NETWORK: MobileNetworkResponse = {
  endpoints: [ENDPOINT],
  connections: [],
  isPartial: false,
};

const EMPTY_NETWORK: MobileNetworkResponse = { ...NETWORK, endpoints: [] };

const mockNetwork = (state: Partial<MobileNetworkState>) =>
  jest.mocked(useMobileNetwork).mockReturnValue({
    network: NETWORK,
    isLoading: false,
    error: undefined,
    refresh: jest.fn(),
    ...state,
  });

const mockCoverage = (state: Partial<MobileHostCoverageState> = {}) =>
  jest.mocked(useMobileHostCoverage).mockReturnValue({
    coverage: { hosts: [], isTruncated: false },
    isLoading: false,
    error: undefined,
    refresh: jest.fn(),
    ...state,
  });

const renderTab = (kpisState: MobileKpisState = KPIS_STATE) =>
  render(<MobileNetworkTab serviceName="shop-mobile" kpisState={kpisState} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

const refreshFilterOptions = jest.fn();
const refreshEnvironments = jest.fn();

const FILTER_OPTIONS = {
  release: [{ key: '2.0.0', count: 3 }],
  os: [{ key: 'iOS', count: 3 }],
  osVersion: [],
  device: [],
  network: [],
  country: [],
  screen: [],
};

const mockFilters = (filters: MobileFilters) =>
  jest.mocked(useMobileFilters).mockReturnValue({
    filters,
    param: undefined,
    setFilter: jest.fn(),
    setFilters: jest.fn(),
    clearFilters: jest.fn(),
    hasActiveFilters: Object.keys(filters).length > 0,
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: 'production', setEnvironment: jest.fn() });
  mockFilters({
    os: [{ value: 'iOS', exclude: false }],
    release: [{ value: '2.0.0', exclude: false }],
  });
  jest.mocked(useMobileFilterState).mockReturnValue({ isFiltered: false });
  jest.mocked(useMobileKuery).mockReturnValue({ kuery: undefined, setKuery: jest.fn() });
  jest.mocked(useMobileRequestFilterOptions).mockReturnValue({
    options: FILTER_OPTIONS,
    isLoading: false,
    refresh: refreshFilterOptions,
  });
  jest.mocked(useMobileRequestEnvironments).mockReturnValue({
    environments: ['production', 'staging'],
    isLoading: false,
    error: undefined,
    refresh: refreshEnvironments,
  });
  jest
    .mocked(useIndices)
    .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
  mockNetwork({});
  mockCoverage();
});

describe('MobileNetworkTab', () => {
  it('renders the toolbar and the request trends (E1)', () => {
    renderTab();

    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.getByTestId('networkTrends')).toBeInTheDocument();
    expect(useMobileNetwork).toHaveBeenCalledWith('shop-mobile');
  });

  it('mounts the connections under the endpoints', () => {
    renderTab();

    const endpoints = screen.getByTestId('endpointsPanel');
    const connections = screen.getByTestId('connectionsPanel');
    expect(endpoints.compareDocumentPosition(connections)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('mounts the traces by host between the endpoints and the connections, with their own state', () => {
    const coverage = { hosts: [], isTruncated: true };
    const error = new Error('boom');
    mockCoverage({ coverage, error });
    renderTab();

    const endpoints = screen.getByTestId('endpointsPanel');
    const hosts = screen.getByTestId('hostCoveragePanel');
    const connections = screen.getByTestId('connectionsPanel');
    expect(endpoints.compareDocumentPosition(hosts)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(hosts.compareDocumentPosition(connections)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(jest.mocked(MobileHostCoveragePanel).mock.calls.at(-1)?.[0]).toEqual({
      coverage,
      isLoading: false,
      hasError: true,
    });
    expect(useMobileHostCoverage).toHaveBeenCalledWith('shop-mobile');
  });

  it("gives the trends the request span queries with the URL's release, OS and environment (E12)", () => {
    renderTab();

    const props = jest.mocked(NetworkTrendsPanel).mock.calls.at(-1)?.[0];
    expect(props?.serviceName).toBe('shop-mobile');
    Object.values(props?.queries ?? {}).forEach((query) => {
      expect(query).toContain(`FROM ${OTEL_TRACES_INDEX}`);
      expect(query).toContain('`resource.attributes.os.name` IN ("iOS")');
      expect(query).toContain('`service.version` IN ("2.0.0")');
      expect(query).toContain('`service.environment` == "production"');
      expect(query).toContain('`service.name` == "shop-mobile"');
      expect(query).toContain('BY trace_id = trace_id, span_id = span_id');
    });
    expect(Object.keys(props?.queries ?? {})).toEqual(['latency', 'failureRate', 'status']);
    // The mobile latency is not the browser's fetch and XHR.
    expect(props?.descriptions?.latency).not.toContain('fetch');
  });

  it("charts the requests of the space's remote clusters too", () => {
    jest.mocked(useIndices).mockReturnValue({
      indices: resolveIndices(['eu-west']),
      isLoading: false,
      isCrossProjectSearch: false,
    });
    renderTab();

    const props = jest.mocked(NetworkTrendsPanel).mock.calls.at(-1)?.[0];
    Object.values(props?.queries ?? {}).forEach((query) => {
      expect(query).toContain(`eu-west:${OTEL_TRACES_INDEX}`);
    });
  });

  it('refreshes the KPIs, the endpoints, the coverage, the summaries status and the chart together', () => {
    const refresh = jest.fn();
    const refreshCoverage = jest.fn();
    mockNetwork({ refresh });
    mockCoverage({ refresh: refreshCoverage });
    renderTab();
    expect(jest.mocked(NetworkTrendsPanel).mock.calls.at(-1)?.[0].lastReloadRequestTime).toBe(
      undefined
    );

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refreshCoverage).toHaveBeenCalledTimes(1);
    expect(KPIS_STATE.refresh).toHaveBeenCalledTimes(1);
    expect(refreshFilterOptions).toHaveBeenCalledTimes(1);
    expect(refreshEnvironments).toHaveBeenCalledTimes(1);
    expect(jest.mocked(NetworkTrendsPanel).mock.calls.at(-1)?.[0].lastReloadRequestTime).toEqual(
      expect.any(Number)
    );
  });

  it("shares the page's filters, with its requests' options and environments, in the toolbar", () => {
    renderTab({ ...KPIS_STATE, kpis: { environments: ['production'] } as MobileKpisState['kpis'] });

    expect(jest.mocked(MobileToolbar).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        tab: 'network',
        filterOptions: FILTER_OPTIONS,
        environments: ['production', 'staging'],
        isLoading: false,
      })
    );
    expect(useMobileRequestFilterOptions).toHaveBeenCalledWith('shop-mobile');
    expect(useMobileRequestEnvironments).toHaveBeenCalledWith('shop-mobile');
    expect(useMobileFilterState).toHaveBeenCalledWith('network');
  });

  it('says why the filters have no values, and retries only them', () => {
    jest.mocked(useMobileRequestFilterOptions).mockReturnValue({
      options: undefined,
      isLoading: false,
      error: new Error('Request timed out'),
      refresh: refreshFilterOptions,
    });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileFilterOptionsError')).toHaveTextContent(
      'Request timed out'
    );
    fireEvent.click(screen.getByTestId('digitalExperienceMobileFilterOptionsRetry'));
    expect(refreshFilterOptions).toHaveBeenCalledTimes(1);
    expect(refreshEnvironments).not.toHaveBeenCalled();
  });

  it('says why the environments are missing, and retries only them', () => {
    jest.mocked(useMobileRequestEnvironments).mockReturnValue({
      environments: undefined,
      isLoading: false,
      error: new Error('Request timed out'),
      refresh: refreshEnvironments,
    });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileFilterOptionsError')).toHaveTextContent(
      'Request timed out'
    );
    fireEvent.click(screen.getByTestId('digitalExperienceMobileFilterOptionsRetry'));
    expect(refreshEnvironments).toHaveBeenCalledTimes(1);
    expect(refreshFilterOptions).not.toHaveBeenCalled();
  });

  it("runs the Network tab's own KQL query in the trends' ES|QL, right after reading the spans", () => {
    jest
      .mocked(useMobileKuery)
      .mockReturnValue({ kuery: 'host : "api.example.com"', setKuery: jest.fn() });
    renderTab();

    expect(useMobileKuery).toHaveBeenCalledWith('network');
    Object.values(jest.mocked(NetworkTrendsPanel).mock.calls.at(-1)?.[0].queries ?? {}).forEach(
      (query) => {
        expect(query).toMatch(/FROM [^\n]+\n\s*\| WHERE KQL\("host : \\"api\.example\.com\\""\)/);
      }
    );
  });

  it('applies every page filter to the trends, excluding a network too', () => {
    mockFilters({
      network: [{ value: 'cell', exclude: true }],
      device: [{ value: 'Pixel 8', exclude: false }],
    });
    renderTab();

    Object.values(jest.mocked(NetworkTrendsPanel).mock.calls.at(-1)?.[0].queries ?? {}).forEach(
      (query) => {
        expect(query).toContain('NOT (`attributes.network.connection.type` IN ("cell"))');
        expect(query).toContain('IN ("Pixel 8")');
      }
    );
  });

  it('says there are no requests, instead of the panels (E14)', () => {
    mockNetwork({ network: EMPTY_NETWORK });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileNetworkEmpty')).toHaveTextContent(
      'No HTTP requests from this application in the selected time range and filters'
    );
    expect(screen.queryByTestId('networkTrends')).toBeNull();
  });

  it('offers to clear the filters in the empty state', () => {
    jest.mocked(useMobileFilterState).mockReturnValue({
      isFiltered: true,
      clearFiltersButton: <button type="button">Clear filters</button>,
    });
    mockNetwork({ network: EMPTY_NETWORK });
    renderTab();

    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });

  it('shows the error with a retry, instead of the panels', () => {
    const refresh = jest.fn();
    mockNetwork({ network: undefined, error: new Error('boom'), refresh });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileNetworkError')).toBeInTheDocument();
    expect(screen.queryByTestId('networkTrends')).toBeNull();
    fireEvent.click(screen.getByTestId('digitalExperienceMobileNetworkRetry'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says when the user can't read every traces index", () => {
    mockNetwork({ network: { ...NETWORK, isPartial: true } });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileNetworkPartialAccess')).toBeInTheDocument();
  });

  it("doesn't warn a traces reader whose requests are complete when the summaries are partial", () => {
    renderTab({ ...KPIS_STATE, kpis: { isPartial: true } as MobileKpisState['kpis'] });

    expect(screen.queryByTestId('digitalExperienceMobileNetworkPartialAccess')).toBeNull();
  });

  it('waits for the indices before charting, so Lens never reads this cluster alone', () => {
    jest
      .mocked(useIndices)
      .mockReturnValue({ indices: LOCAL_INDICES, isLoading: true, isCrossProjectSearch: false });
    const { rerender } = renderTab();
    expect(screen.queryByTestId('networkTrends')).toBeNull();

    jest
      .mocked(useIndices)
      .mockReturnValue({ indices: LOCAL_INDICES, isLoading: false, isCrossProjectSearch: false });
    rerender(<MobileNetworkTab serviceName="shop-mobile" kpisState={KPIS_STATE} />);
    expect(screen.getByTestId('networkTrends')).toBeInTheDocument();
  });

  describe('while the requests load', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('says a slow load is expected once the requests take a while', () => {
      mockNetwork({ network: undefined, isLoading: true });
      const { rerender } = renderTab();
      expect(screen.queryByTestId('digitalExperienceMobileNetworkSlowLoad')).toBeNull();

      act(() => jest.advanceTimersByTime(SLOW_LOAD_DELAY_MS));
      expect(screen.getByTestId('digitalExperienceMobileNetworkSlowLoad')).toBeInTheDocument();

      mockNetwork({});
      rerender(<MobileNetworkTab serviceName="shop-mobile" kpisState={KPIS_STATE} />);
      expect(screen.queryByTestId('digitalExperienceMobileNetworkSlowLoad')).toBeNull();
    });
  });
});

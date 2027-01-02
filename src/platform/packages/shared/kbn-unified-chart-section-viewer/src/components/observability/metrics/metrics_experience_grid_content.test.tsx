/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import type { MetricsExperienceGridContentProps } from './metrics_experience_grid_content';
import { MetricsExperienceGridContent } from './metrics_experience_grid_content';
import * as hooks from './hooks';
import type {
  UnifiedHistogramFetch$,
  UnifiedHistogramFetchParams,
} from '@kbn/unified-histogram/types';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import type { ParsedMetricItem, MetricUnit, Dimension } from '../../../types';
import { METRICS_GRID_SETTINGS_DEFAULTS, METRICS_GRID_SORT_DEFAULTS } from '@kbn/discover-utils';
import { ES_FIELD_TYPES } from '@kbn/field-types';
import * as metricsExperienceStateProvider from './context/metrics_experience_state_provider';
import { getFetch$Mock, getFetchParamsMock } from '@kbn/unified-histogram/__mocks__/fetch_params';
const mockLearnMoreHref =
  'https://www.elastic.co/docs/reference/elasticsearch/configuration-reference/esql-settings#esql-query-metrics-info-max-time-range';
jest.mock('../../../context/external_services', () => ({
  useExternalServices: () => ({
    docLinks: {
      links: {
        query: {
          queryESQLMetricsInfoMaxTimeRange: mockLearnMoreHref,
        },
      },
    },
  }),
}));
import type { MappingTimeSeriesMetricType } from '@elastic/elasticsearch/lib/api/types';

jest.mock('./context/metrics_experience_state_provider');
jest.mock('./hooks');
jest.mock('../../chart', () => ({
  Chart: jest.fn(() => <div data-test-subj="metric-chart" />),
}));

const mockTrackTimeRangeLimit = jest.fn();
jest.mock('../../../context/ebt_telemetry_context', () => ({
  useTelemetry: () => ({
    trackTimeRangeLimit: mockTrackTimeRangeLimit,
  }),
}));

jest.mock('./metrics_grid', () => ({
  MetricsGrid: jest.fn((props: { metricItems: any[] }) =>
    props.metricItems.length === 0 ? (
      <div data-test-subj="metricsExperienceNoData" />
    ) : (
      <div data-test-subj="unifiedMetricsExperienceGrid" />
    )
  ),
}));

/**
 * Mock EuiDelayRender to render immediately in tests.
 */
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  return {
    ...actual,
    EuiDelayRender: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

const useMetricsExperienceStateMock =
  metricsExperienceStateProvider.useMetricsExperienceState as jest.MockedFunction<
    typeof metricsExperienceStateProvider.useMetricsExperienceState
  >;

const usePaginationMock = hooks.usePagination as jest.MockedFunction<typeof hooks.usePagination>;
const useFetchHistogramBoundsMock = hooks.useFetchHistogramBounds as jest.MockedFunction<
  typeof hooks.useFetchHistogramBounds
>;

const dimensions: Dimension[] = [{ name: 'foo' }, { name: 'qux' }];

const metricItems: ParsedMetricItem[] = [
  {
    metricName: 'field1',
    indexName: 'metrics-*',
    units: ['ms'],
    metricTypes: ['counter'],
    fieldTypes: [ES_FIELD_TYPES.LONG],
    dimensionFields: [dimensions[0]],
  },
  {
    metricName: 'field2',
    indexName: 'metrics-*',
    units: ['ms'],
    metricTypes: ['counter'],
    fieldTypes: [ES_FIELD_TYPES.LONG],
    dimensionFields: [dimensions[1]],
  },
];

describe('MetricsExperienceGridContent', () => {
  let fetch$: UnifiedHistogramFetch$;
  let fetchParams: UnifiedHistogramFetchParams;
  let defaultProps: MetricsExperienceGridContentProps;

  beforeEach(() => {
    jest.clearAllMocks();

    fetchParams = getFetchParamsMock({
      filters: [],
      query: { esql: 'FROM metrics-*' },
      esqlVariables: [],
      relativeTimeRange: { from: 'now-15m', to: 'now' },
    });

    // Create new Subject for each test to prevent memory leaks
    fetch$ = getFetch$Mock(fetchParams);

    defaultProps = {
      metricItems,
      activeDimensions: [],
      services: {} as any,
      discoverFetch$: fetch$,
      fetchParams,
      onBrushEnd: jest.fn(),
      onFilter: jest.fn(),
      actions: {
        openInNewTab: jest.fn(),
        updateESQLQuery: jest.fn(),
      },
      histogramCss: { name: '', styles: '' },
      isTabSelected: true,
      isComponentVisible: true,
    };

    useMetricsExperienceStateMock.mockReturnValue({
      currentPage: 0,
      selectedDimensions: [],
      onDimensionsChange: jest.fn(),
      onPageChange: jest.fn(),
      isFullscreen: false,
      searchTerm: '',
      onSearchTermChange: jest.fn(),
      onToggleFullscreen: jest.fn(),
      onExitFullscreen: jest.fn(),
      flyoutState: undefined,
      onFlyoutStateChange: jest.fn(),
      onFlyoutSelectedTabChange: jest.fn(),
      metricsSort: METRICS_GRID_SORT_DEFAULTS,
      onMetricsSortChange: jest.fn(),
      profileId: 'test-profile-id',
      gridSettings: { ...METRICS_GRID_SETTINGS_DEFAULTS, histogramVisualization: 'lnsHeatmap' },
      recentlyExploredMetrics: [],
      onGridSettingsChange: jest.fn(),
    });

    usePaginationMock.mockReturnValue({
      currentPageItems: [metricItems[0]],
      totalPages: 1,
      totalCount: 1,
    });

    useFetchHistogramBoundsMock.mockReturnValue({ loading: false, bounds: new Map() });
  });

  afterEach(() => {
    // Complete the Subject to prevent memory leaks and hanging tests
    fetch$.complete();
  });

  it('renders the grid with paginated fields', () => {
    const { getByTestId } = render(<MetricsExperienceGridContent {...defaultProps} />, {
      wrapper: IntlProvider,
    });

    expect(getByTestId('metricsExperienceRendered')).toBeInTheDocument();
  });

  it('renders the no data state when filtered/paginated fields returns no fields', () => {
    usePaginationMock.mockReturnValue({
      currentPageItems: [],
      totalPages: 0,
      totalCount: 0,
    });

    const { getByTestId } = render(
      <MetricsExperienceGridContent {...defaultProps} metricItems={[]} />,
      {
        wrapper: IntlProvider,
      }
    );

    expect(getByTestId('metricsExperienceNoData')).toBeInTheDocument();
  });

  it('filters fields by search term and respects page size', () => {
    // 20 fields, 10 with "cpu" in the name
    const allFieldsSomeWithCpu = Array.from({ length: 20 }, (_, i) => ({
      metricName: i % 2 === 0 ? `cpu_field_${i}` : `mem_field_${i}`,
      dimensionFields: [dimensions[0]],
      indexName: 'metrics-*',
      units: ['ms'] as MetricUnit[],
      metricTypes: ['counter'] as MappingTimeSeriesMetricType[],
      fieldTypes: [ES_FIELD_TYPES.LONG] as ES_FIELD_TYPES[],
    }));

    useMetricsExperienceStateMock.mockReturnValue({
      currentPage: 0,
      selectedDimensions: [],
      onDimensionsChange: jest.fn(),
      onPageChange: jest.fn(),
      isFullscreen: false,
      searchTerm: 'cpu',
      onSearchTermChange: jest.fn(),
      onToggleFullscreen: jest.fn(),
      onExitFullscreen: jest.fn(),
      flyoutState: undefined,
      onFlyoutStateChange: jest.fn(),
      onFlyoutSelectedTabChange: jest.fn(),
      metricsSort: METRICS_GRID_SORT_DEFAULTS,
      onMetricsSortChange: jest.fn(),
      profileId: 'test-profile-id',
      gridSettings: { ...METRICS_GRID_SETTINGS_DEFAULTS, histogramVisualization: 'lnsHeatmap' },
      recentlyExploredMetrics: [],
      onGridSettingsChange: jest.fn(),
    });

    const cpuMetricItems = allFieldsSomeWithCpu.filter((f) => f.metricName.includes('cpu'));

    usePaginationMock.mockReturnValue({
      currentPageItems: cpuMetricItems.slice(0, 5),
      totalPages: 2,
      totalCount: cpuMetricItems.length,
    });

    const { getByText } = render(
      <MetricsExperienceGridContent {...defaultProps} metricItems={allFieldsSomeWithCpu} />,
      {
        wrapper: IntlProvider,
      }
    );

    expect(getByText('10 metrics')).toBeInTheDocument();
  });

  it('renders the <MetricsGrid />', () => {
    const { getByTestId } = render(<MetricsExperienceGridContent {...defaultProps} />, {
      wrapper: IntlProvider,
    });

    expect(getByTestId('unifiedMetricsExperienceGrid')).toBeInTheDocument();
  });

  it('renders the loading state when Discover is reloading', () => {
    const { getByTestId } = render(
      <MetricsExperienceGridContent {...defaultProps} isDiscoverLoading />,
      {
        wrapper: IntlProvider,
      }
    );

    expect(getByTestId('metricsExperienceProgressBar')).toBeInTheDocument();
  });

  it('passes activeDimensions prop to MetricsGrid', () => {
    const { MetricsGrid } = jest.requireMock('./metrics_grid');

    render(<MetricsExperienceGridContent {...defaultProps} activeDimensions={[dimensions[0]]} />, {
      wrapper: IntlProvider,
    });

    const lastCall = (MetricsGrid as jest.Mock).mock.calls[
      (MetricsGrid as jest.Mock).mock.calls.length - 1
    ][0];
    expect(lastCall.dimensions).toEqual([dimensions[0]]);
  });

  it('fetches histogram bounds for the visible page from the loaded fetch params', () => {
    const loadedFetchParams = {
      ...fetchParams,
      query: { esql: 'TS test-metrics-histograms | WHERE host.name == "a"' },
    };

    render(
      <MetricsExperienceGridContent
        {...defaultProps}
        fetchParams={loadedFetchParams}
        loadedFetchParams={loadedFetchParams}
      />,
      { wrapper: IntlProvider }
    );

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        metricItems: [metricItems[0]],
        fetchParams: loadedFetchParams,
        originalSource: 'test-metrics-histograms',
        whereStatements: ['host.name == "a"'],
        profileId: 'test-profile-id',
      })
    );

    const { MetricsGrid } = jest.requireMock('./metrics_grid');
    expect(MetricsGrid).toHaveBeenLastCalledWith(
      expect.objectContaining({
        histogramBounds: expect.any(Map),
        histogramBoundsLoading: false,
      }),
      expect.anything()
    );
  });

  it('builds the histogram bounds fetch from the loaded fetch params, not the in-flight ones', () => {
    const loadedFetchParams = {
      ...fetchParams,
      searchSessionId: 'loaded-session',
      query: { esql: 'TS test-metrics-histograms | WHERE host.name == "a"' },
    };

    render(
      <MetricsExperienceGridContent
        {...defaultProps}
        fetchParams={{
          ...fetchParams,
          searchSessionId: 'next-session',
          query: { esql: 'TS in-flight-* | WHERE host.name == "b"' },
        }}
        loadedFetchParams={loadedFetchParams}
      />,
      { wrapper: IntlProvider }
    );

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fetchParams: loadedFetchParams,
        originalSource: 'test-metrics-histograms',
        whereStatements: ['host.name == "a"'],
      })
    );
  });

  it('passes only the metadata fields that the WHERE uses to the grid and the histogram bounds fetch', () => {
    const loadedFetchParams = {
      ...fetchParams,
      query: {
        esql: 'TS test-metrics-histograms METADATA _id, _ignored | WHERE _ignored IS NULL',
      },
    };

    render(
      <MetricsExperienceGridContent
        {...defaultProps}
        fetchParams={loadedFetchParams}
        loadedFetchParams={loadedFetchParams}
      />,
      { wrapper: IntlProvider }
    );

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadataFields: ['_ignored'] })
    );

    const { MetricsGrid } = jest.requireMock('./metrics_grid');
    expect(MetricsGrid).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadataFields: ['_ignored'] }),
      expect.anything()
    );
  });

  it('passes no metadata fields when the WHERE does not use them', () => {
    const loadedFetchParams = {
      ...fetchParams,
      query: { esql: 'TS test-metrics-histograms METADATA _id | WHERE host.name == "a"' },
    };

    render(
      <MetricsExperienceGridContent
        {...defaultProps}
        fetchParams={loadedFetchParams}
        loadedFetchParams={loadedFetchParams}
      />,
      { wrapper: IntlProvider }
    );

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadataFields: [] })
    );
  });

  it('sends no fetch params to the histogram bounds hook before METRICS_INFO has landed', () => {
    render(<MetricsExperienceGridContent {...defaultProps} />, { wrapper: IntlProvider });

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fetchParams: undefined,
        whereStatements: [],
        originalSource: undefined,
      })
    );
  });

  it('keeps the histogram bounds fetch enabled while Discover is loading so previous bounds survive', () => {
    render(<MetricsExperienceGridContent {...defaultProps} isDiscoverLoading />, {
      wrapper: IntlProvider,
    });

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true })
    );
  });

  it('skips the histogram bounds fetch when a percentile is selected', () => {
    useMetricsExperienceStateMock.mockReturnValue({
      ...useMetricsExperienceStateMock(),
      gridSettings: {
        ...METRICS_GRID_SETTINGS_DEFAULTS,
        histogramPercentile: 'p95',
        histogramVisualization: 'lnsXY',
      },
    });

    render(<MetricsExperienceGridContent {...defaultProps} />, { wrapper: IntlProvider });

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('shows the coverage sentence and an info icon when metrics were returned within a limited range', () => {
    const { getByTestId, queryByTestId } = render(
      <MetricsExperienceGridContent
        {...defaultProps}
        timeRangeLimitPeriod="1d"
        hasFetchedMetrics
      />,
      { wrapper: IntlProvider }
    );

    expect(getByTestId('metricsExperienceRendered')).toHaveTextContent(
      '1 metric ingesting data in the last 1 day of the selected time range'
    );
    expect(getByTestId('metricsExperienceTimeRangeLimitInfo')).toBeInTheDocument();
    expect(queryByTestId('metricsExperienceTimeRangeLimitEmpty')).not.toBeInTheDocument();
    expect(mockTrackTimeRangeLimit).toHaveBeenCalledWith({ notice: 'icon', action: 'shown' });

    fireEvent.click(getByTestId('metricsExperienceTimeRangeLimitInfo'));
    fireEvent.click(getByTestId('metricsExperienceTimeRangeLimitLearnMore'));

    expect(getByTestId('metricsExperienceTimeRangeLimitLearnMore')).toHaveAttribute(
      'href',
      mockLearnMoreHref
    );
    expect(mockTrackTimeRangeLimit).toHaveBeenCalledWith({ notice: 'icon', action: 'learn_more' });
  });

  it('names the interval from the warning in the coverage sentence', () => {
    const { getByTestId } = render(
      <MetricsExperienceGridContent
        {...defaultProps}
        timeRangeLimitPeriod="7d"
        hasFetchedMetrics
      />,
      { wrapper: IntlProvider }
    );

    expect(getByTestId('metricsExperienceRendered')).toHaveTextContent(
      '1 metric ingesting data in the last 7 days of the selected time range'
    );
  });

  it('shows a centered message when no metrics were returned and the search has rows', () => {
    usePaginationMock.mockReturnValue({ currentPageItems: [], totalPages: 0, totalCount: 0 });

    const { getByTestId, queryByTestId, getByText } = render(
      <MetricsExperienceGridContent
        {...defaultProps}
        metricItems={[]}
        timeRangeLimitPeriod="1d"
        hasSearchResults
      />,
      { wrapper: IntlProvider }
    );

    expect(getByTestId('metricsExperienceTimeRangeLimitEmptyIcon')).toBeInTheDocument();
    expect(
      getByText('No metrics ingesting data in the last 1 day of the selected time range.')
    ).toBeInTheDocument();
    expect(getByTestId('metricsExperienceTimeRangeLimitLearnMore')).toHaveAttribute(
      'href',
      mockLearnMoreHref
    );
    expect(queryByTestId('unifiedMetricsExperienceGrid')).not.toBeInTheDocument();
    expect(mockTrackTimeRangeLimit).toHaveBeenCalledWith({ notice: 'message', action: 'shown' });
  });

  it('keeps the current empty grid when the limit warning arrives but the search has no rows', () => {
    usePaginationMock.mockReturnValue({ currentPageItems: [], totalPages: 0, totalCount: 0 });

    const { getByTestId, queryByTestId } = render(
      <MetricsExperienceGridContent {...defaultProps} metricItems={[]} timeRangeLimitPeriod="1d" />,
      { wrapper: IntlProvider }
    );

    expect(getByTestId('metricsExperienceNoData')).toBeInTheDocument();
    expect(queryByTestId('metricsExperienceTimeRangeLimitEmpty')).not.toBeInTheDocument();
    expect(mockTrackTimeRangeLimit).not.toHaveBeenCalled();
  });

  it('keeps the icon notice when a toolbar filter leaves nothing but Elasticsearch returned metrics', () => {
    const { getByTestId, queryByTestId, rerender } = render(
      <MetricsExperienceGridContent
        {...defaultProps}
        timeRangeLimitPeriod="1d"
        hasSearchResults
        hasFetchedMetrics
      />,
      { wrapper: IntlProvider }
    );

    expect(getByTestId('metricsExperienceTimeRangeLimitInfo')).toBeInTheDocument();
    expect(queryByTestId('metricsExperienceTimeRangeLimitEmpty')).not.toBeInTheDocument();
    expect(mockTrackTimeRangeLimit).toHaveBeenCalledTimes(1);
    expect(mockTrackTimeRangeLimit).toHaveBeenCalledWith({ notice: 'icon', action: 'shown' });

    usePaginationMock.mockReturnValue({ currentPageItems: [], totalPages: 0, totalCount: 0 });

    rerender(
      <MetricsExperienceGridContent
        {...defaultProps}
        metricItems={[]}
        timeRangeLimitPeriod="1d"
        hasSearchResults
        hasFetchedMetrics
      />
    );

    expect(queryByTestId('metricsExperienceTimeRangeLimitEmpty')).not.toBeInTheDocument();
    expect(getByTestId('metricsExperienceRendered')).toHaveTextContent(
      '0 metrics ingesting data in the last 1 day of the selected time range'
    );
    expect(mockTrackTimeRangeLimit).toHaveBeenCalledTimes(1);
    expect(mockTrackTimeRangeLimit).not.toHaveBeenCalledWith({
      notice: 'message',
      action: 'shown',
    });
  });

  it('keeps the histogram bounds fetch disabled while the chart section is hidden', () => {
    render(<MetricsExperienceGridContent {...defaultProps} isComponentVisible={false} />, {
      wrapper: IntlProvider,
    });

    expect(useFetchHistogramBoundsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });
});

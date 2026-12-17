/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Capabilities } from '@kbn/core/public';
import type { Suggestion } from '@kbn/lens-plugin/public';
import { createDefaultInspectorAdapters, type Datatable } from '@kbn/expressions-plugin/common';
import { RequestAdapter, RequestStatus } from '@kbn/inspector-plugin/public';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import { UnifiedHistogramFetchStatus } from '../../types';
import React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { allSuggestionsMock } from '../../__mocks__/suggestions';
import { checkChartAvailability } from './utils/check_chart_availability';
import type { DataSource } from '@kbn/data-source';
import { DataViewSource, EsqlSource } from '@kbn/data-source';
import { dataViewMock } from '../../__mocks__/data_view';
import { dataViewWithTimefieldMock } from '../../__mocks__/data_view_with_timefield';
import { getFetchParamsMock, getFetch$Mock } from '../../__mocks__/fetch_params';
import { getLensVisMock } from '../../__mocks__/lens_vis';
import { of } from 'rxjs';
import { I18nProvider } from '@kbn/i18n-react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { searchSourceInstanceMock } from '@kbn/data-plugin/common/search/search_source/mocks';
import { UnifiedHistogramChart, type UnifiedHistogramChartProps } from './chart';
import type { HistogramComparisonStatus } from './histogram_comparison_badge';
import { splitHistogramTable } from './split_histogram_table';
import { lensSaveModalComponentMock, unifiedHistogramServicesMock } from '../../__mocks__/services';
import userEvent from '@testing-library/user-event';

type LoadCounts = NonNullable<UnifiedHistogramChartProps['comparison']>['loadCounts'];

jest.mock('./hooks/use_edit_visualization', () => ({
  useEditVisualization: () => mockUseEditVisualization,
}));
jest.mock('./chart_config_panel', () => ({
  ChartConfigPanel: () => <div data-test-subj="chartConfigPanel" />,
}));

let mockUseEditVisualization: jest.Mock | undefined = jest.fn();
const mockedSearchSourceInstanceMockFetch$ = jest.mocked(searchSourceInstanceMock.fetch$);

interface MountComponentProps {
  noChart?: boolean;
  noHits?: boolean;
  noBreakdown?: boolean;
  chartHidden?: boolean;
  dataSource?: DataSource;
  allSuggestions?: Suggestion[];
  isEsql?: boolean;
  hasDashboardPermissions?: boolean;
  isChartLoading?: boolean;
  isTransformationalESQL?: boolean;
  mockEditVisualization?: jest.Mock | undefined;
  withLensActions?: boolean;
  comparison?: UnifiedHistogramChartProps['comparison'];
}

const toggleActionsTestId = 'default-chart-toggle-actions';
const embeddable = jest.mocked(unifiedHistogramServicesMock.lens.EmbeddableComponent);
const lastLensProps = () => embeddable.mock.calls[embeddable.mock.calls.length - 1][0];

const mountComponent = async (mountProps: MountComponentProps = {}) => {
  const {
    noChart,
    noHits,
    noBreakdown,
    chartHidden = false,
    dataSource: propsDataSource,
    allSuggestions,
    isEsql,
    hasDashboardPermissions,
    isChartLoading,
    isTransformationalESQL,
    withLensActions,
    comparison,
  } = mountProps;
  const dataSource = propsDataSource ?? new DataViewSource(dataViewWithTimefieldMock);
  const lensDataView =
    dataSource instanceof DataViewSource ? dataSource.getDataView() : dataViewWithTimefieldMock;
  const esqlQuery = isTransformationalESQL
    ? 'from logs | limit 10 | stats var0 = avg(bytes) by extension'
    : 'from logs | limit 10';
  EsqlSource.clearCache();
  const fetchDataSource = isEsql
    ? await EsqlSource.create({
        query: esqlQuery,
        timeFieldName: dataSource.isTimeBased() ? '@timestamp' : undefined,
      })
    : dataSource;

  // Handle mockEditVisualization separately to distinguish between "not passed" and "passed as undefined"
  mockUseEditVisualization =
    'mockEditVisualization' in mountProps ? mountProps.mockEditVisualization : jest.fn();
  mockedSearchSourceInstanceMockFetch$.mockImplementation(
    jest.fn().mockReturnValue(of({ rawResponse: { hits: { total: noHits ? 0 : 2 } } }))
  );

  const services = {
    ...unifiedHistogramServicesMock,
    capabilities: {
      dashboard_v2: {
        showWriteControls: hasDashboardPermissions ?? true,
      },
    } as unknown as Capabilities,
  };

  const chart = noChart
    ? undefined
    : {
        status: 'complete' as UnifiedHistogramFetchStatus,
        hidden: chartHidden,
        timeInterval: 'auto',
        bucketInterval: {
          scaled: true,
          description: 'test',
          scale: 2,
        },
      };

  const fetchParams = getFetchParamsMock({
    dataSource: fetchDataSource,
    query: isEsql
      ? { esql: esqlQuery }
      : {
          language: 'kuery',
          query: '',
        },
    filters: [],
    esqlVariables: [],
    relativeTimeRange: { from: '2020-05-14T11:05:13.590', to: '2020-05-14T11:20:13.590' },
  });
  fetchParams.breakdown = noBreakdown ? undefined : { field: undefined };

  const lensVisService = (
    await getLensVisMock({
      query: fetchParams.query,
      filters: fetchParams.filters,
      timeInterval: 'auto',
      dataView: lensDataView,
      breakdownField: fetchParams.breakdown?.field,
      columns: [],
      allSuggestions,
      isTransformationalESQL,
    })
  ).lensService;

  const props: UnifiedHistogramChartProps = {
    lensVisService,
    lensVisServiceState: lensVisService.state$.getValue(),
    services,
    hits: noHits
      ? undefined
      : {
          status: 'complete' as UnifiedHistogramFetchStatus,
          total: 2,
        },
    chart,
    isChartLoading: Boolean(isChartLoading),
    onChartHiddenChange: jest.fn(),
    onTimeIntervalChange: jest.fn(),
    withDefaultActions: undefined,
    isChartAvailable: checkChartAvailability({ chart, dataSource: fetchDataSource }),
    isHistogramComparisonAvailable: true,
    withLensActions,
    renderToggleActions: () => <span data-test-subj={toggleActionsTestId}>Toggle actions</span>,
    fetch$: getFetch$Mock(),
    fetchParams,
    dataLoading$: undefined,
    lensAdapters: undefined,
    comparison,
  };

  const { rerender } = renderWithI18n(<UnifiedHistogramChart {...props} />);

  act(() => {
    props.fetch$?.next({
      fetchParams: props.fetchParams,
      lensVisServiceState: props.lensVisServiceState,
    });
  });

  // Keep the provider so this updates the mounted chart instead of remounting it.
  const renderChart = (overrides: Partial<UnifiedHistogramChartProps> = {}) =>
    rerender(
      <I18nProvider>
        <UnifiedHistogramChart {...props} {...overrides} />
      </I18nProvider>
    );

  return { mockOnEditVisualization: mockUseEditVisualization, props, renderChart };
};

describe('Chart', () => {
  test('renders a hidden placeholder when chart is undefined', async () => {
    await mountComponent({ noChart: true });

    expect(screen.getByTestId('unifiedHistogramChartPanelHidden')).toBeVisible();
  });

  test('should render chart toggle actions when chart is defined', async () => {
    await mountComponent();

    expect(screen.queryByTestId(toggleActionsTestId)).toBeVisible();
  });

  test('should not render chart toggle actions when chart is hidden', async () => {
    await mountComponent({ chartHidden: true });

    expect(screen.queryByTestId(toggleActionsTestId)).not.toBeInTheDocument();
  });

  test('render when chart is defined and onEditVisualization is undefined', async () => {
    await mountComponent({ mockEditVisualization: undefined });

    expect(screen.getByTestId(toggleActionsTestId)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit visualization' })).not.toBeInTheDocument();
  });

  test('render when chart is defined and onEditVisualization is defined', async () => {
    await mountComponent();

    expect(screen.getByTestId(toggleActionsTestId)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit visualization' })).toBeVisible();
  });

  test('render when chart.hidden is true', async () => {
    await mountComponent({ chartHidden: true });

    expect(screen.getByTestId('unifiedHistogramChartPanelHidden')).toBeVisible();
    expect(screen.queryByTestId('unifiedHistogramChart')).not.toBeInTheDocument();
  });

  test('render when chart.hidden is false', async () => {
    await mountComponent({ chartHidden: false });

    expect(screen.getByTestId(toggleActionsTestId)).toBeVisible();
    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
  });

  test('should render when is text based, transformational and non-time-based', async () => {
    await mountComponent({
      isEsql: true,
      dataSource: new DataViewSource(dataViewMock),
      isTransformationalESQL: true,
    });

    expect(screen.getByTestId(toggleActionsTestId)).toBeVisible();
    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit visualization' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save visualization to dashboard' })).toBeVisible();
  });

  test('should not render when is text based, non-transformational and non-time-based', async () => {
    await mountComponent({
      isEsql: true,
      dataSource: new DataViewSource(dataViewMock),
      isTransformationalESQL: false,
    });

    expect(screen.getByTestId('unifiedHistogramChartPanelHidden')).toBeVisible();
    expect(screen.queryByTestId('unifiedHistogramChart')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit visualization' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save visualization to dashboard' })
    ).not.toBeInTheDocument();
  });

  test('should not render when is text based, non-transformational, non-time-based and suggestions are available', async () => {
    await mountComponent({
      allSuggestions: allSuggestionsMock,
      isEsql: true,
      dataSource: new DataViewSource(dataViewMock),
      isTransformationalESQL: false,
    });

    expect(screen.getByTestId('unifiedHistogramChartPanelHidden')).toBeVisible();
    expect(screen.queryByTestId('unifiedHistogramChart')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit visualization' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save visualization to dashboard' })
    ).not.toBeInTheDocument();
  });

  test('should render when is text based, non-transformational and time-based', async () => {
    await mountComponent({
      isEsql: true,
      isTransformationalESQL: false,
    });

    expect(screen.getByTestId(toggleActionsTestId)).toBeVisible();
    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit visualization' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save visualization to dashboard' })).toBeVisible();
  });

  test('should render when is text based, transformational and time-based', async () => {
    await mountComponent({
      isEsql: true,
      isTransformationalESQL: true,
    });

    expect(screen.getByTestId(toggleActionsTestId)).toBeVisible();
    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit visualization' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save visualization to dashboard' })).toBeVisible();
  });

  test('should not render when is text based, transformational and no suggestions available', async () => {
    await mountComponent({
      allSuggestions: [],
      isEsql: true,
      isTransformationalESQL: true,
    });

    expect(screen.getByTestId('unifiedHistogramChartPanelHidden')).toBeVisible();
    expect(screen.queryByTestId('unifiedHistogramChart')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit visualization' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save visualization to dashboard' })
    ).not.toBeInTheDocument();
  });

  test('render progress bar when text based and request is loading', async () => {
    jest.useFakeTimers();

    await mountComponent({ isEsql: true, isChartLoading: true });

    act(() => {
      jest.advanceTimersByTime(500);
    });

    const section = screen.getByTestId('unifiedHistogramRendered');
    const progressBar = section.querySelector('.euiProgress');

    expect(progressBar).toBeVisible();
    expect(progressBar).toHaveClass('euiProgress');

    jest.useRealTimers();
  });

  test('triggers onEditVisualization on click', async () => {
    const user = userEvent.setup();
    const { mockOnEditVisualization } = await mountComponent();

    expect(mockOnEditVisualization).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Edit visualization' }));

    expect(mockOnEditVisualization).toHaveBeenCalled();
  });

  it('should not render chart if data view is not time based', async () => {
    await mountComponent({ dataSource: new DataViewSource(dataViewMock) });

    expect(screen.queryByText('unifiedHistogramChart')).not.toBeInTheDocument();
  });

  it('should render chart if data view is time based', async () => {
    await mountComponent();

    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
  });

  it('should render BreakdownFieldSelector when chart is visible and breakdown is defined', async () => {
    await mountComponent();

    expect(screen.getByText('No breakdown')).toBeVisible();
  });

  it('should not render BreakdownFieldSelector when chart is hidden', async () => {
    await mountComponent({ chartHidden: true });

    expect(screen.queryByText('unifiedHistogramChart')).not.toBeInTheDocument();
    expect(screen.queryByText('No breakdown')).not.toBeInTheDocument();
  });

  it('should not render BreakdownFieldSelector when chart is visible and breakdown is undefined', async () => {
    await mountComponent({ noBreakdown: true });

    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(screen.queryByText('No breakdown')).not.toBeInTheDocument();
  });

  it('should not render the save button when text-based and the dashboard save by value permissions are false', async () => {
    await mountComponent({
      allSuggestions: [],
      isTransformationalESQL: false,
      isEsql: true,
      hasDashboardPermissions: false,
    });

    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Save visualization to dashboard' })
    ).not.toBeInTheDocument();
  });

  it('should not render the save button when the dashboard save by value permissions are false', async () => {
    await mountComponent({
      allSuggestions: allSuggestionsMock,
      hasDashboardPermissions: false,
    });

    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Save visualization to dashboard' })
    ).not.toBeInTheDocument();
  });

  it('hides Lens edit and save actions when withLensActions is false', async () => {
    await mountComponent({
      isEsql: true,
      dataSource: new DataViewSource(dataViewMock),
      isTransformationalESQL: true,
      withLensActions: false,
    });

    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(screen.queryByTestId('unifiedHistogramEditFlyoutVisualization')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unifiedHistogramEditVisualization')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unifiedHistogramSaveVisualization')).not.toBeInTheDocument();
  });

  it('hides the Lens app edit action when withLensActions is false', async () => {
    await mountComponent({ withLensActions: false });

    expect(screen.getByTestId('unifiedHistogramChart')).toBeVisible();
    expect(screen.queryByTestId('unifiedHistogramEditVisualization')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unifiedHistogramSaveVisualization')).not.toBeInTheDocument();
  });

  it('opens save modal with an empty title', async () => {
    const user = userEvent.setup();
    lensSaveModalComponentMock.mockClear();

    await mountComponent({
      isEsql: true,
      isTransformationalESQL: true,
      dataSource: new DataViewSource(dataViewMock),
    });

    await user.click(screen.getByRole('button', { name: 'Save visualization to dashboard' }));

    expect(lensSaveModalComponentMock).toHaveBeenCalled();
    const firstCall = lensSaveModalComponentMock.mock.calls[0] as unknown as
      | [{ initialInput: { attributes: { title: string } } }]
      | undefined;
    expect(firstCall).toBeDefined();
    expect(firstCall![0].initialInput.attributes.title).toBe('');
  });

  describe('Inspector requests', () => {
    const mountWithChartLoad = async () => {
      const onChartLoad = jest.fn();
      const { renderChart } = await mountComponent({
        isEsql: true,
        isTransformationalESQL: true,
        dataSource: new DataViewSource(dataViewMock),
      });
      renderChart({ onChartLoad });
      return onChartLoad;
    };
    const loadRequests = async (requests: RequestAdapter) => {
      const adapters = createDefaultInspectorAdapters();
      adapters.requests = requests;
      await act(async () => {
        lastLensProps().onLoad?.(false, adapters);
      });
    };

    beforeEach(() => embeddable.mockClear());

    it('updates one Inspector adapter when the base histogram reloads', async () => {
      const onChartLoad = await mountWithChartLoad();
      const lensRequests = new RequestAdapter();
      lensRequests.start('Visualization', { id: 'histogram' }).ok({});
      await loadRequests(lensRequests);
      const stableRequests = onChartLoad.mock.calls.at(-1)?.[0].adapters.requests as RequestAdapter;
      const onChange = jest.fn();
      stableRequests.on('change', onChange);

      lensRequests.reset();
      lensRequests.start('Visualization', { id: 'refreshed' }).ok({});
      await loadRequests(lensRequests);

      expect(onChartLoad.mock.calls.at(-1)?.[0].adapters.requests).toBe(stableRequests);
      expect(onChange).toHaveBeenCalled();
      expect(stableRequests.getRequests().map((request) => request.id)).toEqual(['refreshed']);
    });

    it('keeps a failed histogram request inspectable', async () => {
      const onChartLoad = await mountWithChartLoad();
      const lensRequests = new RequestAdapter();
      lensRequests.start('Visualization', { id: 'failed' }).error({ json: { error: true } });

      await loadRequests(lensRequests);

      const stableRequests = onChartLoad.mock.calls.at(-1)?.[0].adapters.requests as RequestAdapter;
      expect(stableRequests.getRequests()).toEqual([
        expect.objectContaining({
          id: 'failed',
          name: 'Visualization',
          status: RequestStatus.ERROR,
        }),
      ]);
    });
  });

  describe('comparison', () => {
    const histogramTable = {
      type: 'datatable',
      columns: [
        {
          id: 'timestamp',
          name: '@timestamp every 30 minute',
          meta: { type: 'date', esMeta: { bucket: { interval: 30, unit: 'minute' } } },
        },
        { id: 'results', name: 'results', meta: { type: 'number' } },
      ],
      rows: [
        { timestamp: 1, results: 10 },
        { timestamp: 2, results: 4 },
      ],
    } as Datatable;
    const layerId = '662552df-2cdc-4539-bf3b-73b9f827252c';
    const histogramAdapters = () => {
      const adapters = createDefaultInspectorAdapters();
      adapters.tables.tables[layerId] = histogramTable;
      return adapters;
    };
    const comparisonAdapters = () => {
      const adapters = createDefaultInspectorAdapters();
      const split = splitHistogramTable({
        table: histogramTable,
        timeColumn: 'timestamp',
        counts: [{ timestamp: 1, count: 3 }],
        label: 'Selected pattern',
        remainderLabel: 'Other',
      });
      adapters.tables.tables[layerId] = split!.table;
      return adapters;
    };
    const userColumnsNamedLikeComparison = () => {
      const adapters = histogramAdapters();
      adapters.tables.tables[layerId] = {
        ...histogramTable,
        columns: [
          ...histogramTable.columns,
          { id: 'overlay', name: 'overlay', meta: { type: 'number' } },
          { id: 'remainder', name: 'remainder', meta: { type: 'number' } },
        ],
      };
      return adapters;
    };
    const histogramAttributes = {
      title: 'Histogram',
      visualizationType: 'lnsXY',
      references: [],
      state: {
        datasourceStates: {
          textBased: {
            layers: {
              [layerId]: {
                columns: [
                  { columnId: 'timestamp', fieldName: 'timestamp', meta: { type: 'date' } },
                  { columnId: 'results', fieldName: 'results', meta: { type: 'number' } },
                ],
              },
            },
          },
        },
        visualization: {
          layers: [{ layerId, seriesType: 'bar_stacked', accessors: ['results'] }],
        },
        query: { esql: 'from logs' },
        filters: [],
      },
    } as unknown as LensAttributes;
    const createComparison = () => ({
      key: 'pattern',
      label: 'Selected pattern',
      description: 'Failed login',
      loadCounts: jest.fn().mockResolvedValue([{ timestamp: 1, count: 3 }]),
      onClear: jest.fn(),
    });
    const editButton = () => screen.getByTestId('unifiedHistogramEditFlyoutVisualization');
    const lensLayer = () => {
      const { attributes } = lastLensProps();
      const visualization = attributes.state.visualization as {
        layers: Array<{ accessors: string[] }>;
      };
      return {
        accessors: visualization.layers[0].accessors,
        table: attributes.state.datasourceStates.textBased?.layers[layerId]?.table,
      };
    };
    const loadHistogram = async (adapters = histogramAdapters()) => {
      await act(async () => {
        lastLensProps().onLoad?.(false, adapters);
      });
    };
    const completeComparisonRender = async () => {
      const { onLoad } = lastLensProps();
      await act(async () => {
        onLoad?.(true, undefined);
        onLoad?.(false, comparisonAdapters());
      });
    };
    const expectComparisonStatus = (status: HistogramComparisonStatus) => {
      const badge = screen.queryByTestId('unifiedHistogramComparisonBadge');
      const note = screen.queryByTestId('unifiedHistogramComparisonNote');
      const spinner = screen.queryByRole('progressbar', { name: 'Loading comparison' });
      if (status === 'loading') {
        expect(badge).toBeInTheDocument();
        expect(spinner).toBeVisible();
        expect(note).not.toBeInTheDocument();
        return;
      }
      expect(spinner).not.toBeInTheDocument();
      const info = screen.queryByTestId('unifiedHistogramComparisonInfo');
      if (status === 'unavailable') {
        expect(note).toHaveTextContent('Comparison is unavailable.');
        expect(info).toBeInTheDocument();
        return;
      }
      if (status === 'approximate') {
        expect(note).not.toBeInTheDocument();
        expect(info).toBeInTheDocument();
        return;
      }
      expect(note).not.toBeInTheDocument();
      expect(info).not.toBeInTheDocument();
    };
    const expectComparisonExplanation = async (text: string) => {
      fireEvent.mouseOver(screen.getByTestId('unifiedHistogramComparisonInfo'));
      expect(await screen.findByRole('tooltip')).toHaveTextContent(text);
    };
    const emitHistogramFetch = (
      { fetch$, lensVisServiceState }: UnifiedHistogramChartProps,
      fetchParams: UnifiedHistogramChartProps['fetchParams'],
      attributes: LensAttributes = histogramAttributes
    ) => {
      act(() => {
        fetch$.next({
          fetchParams,
          lensVisServiceState: {
            ...lensVisServiceState,
            visContext: { ...lensVisServiceState.visContext!, attributes },
          },
        });
      });
    };
    const mountHistogramComparison = async (
      comparison: UnifiedHistogramChartProps['comparison']
    ) => {
      const mounted = await mountComponent({ isEsql: true, comparison });
      emitHistogramFetch(mounted.props, mounted.props.fetchParams);
      return mounted;
    };
    const mountRenderedComparison = async (comparison = createComparison()) => {
      const mounted = await mountHistogramComparison(comparison);
      await loadHistogram();
      await completeComparisonRender();
      return mounted;
    };

    beforeEach(() => embeddable.mockClear());

    it('reports unavailable without counting when the chart is not a single bar series', async () => {
      const comparison = createComparison();
      await mountComponent({ isEsql: true, comparison });

      await loadHistogram();

      expect(comparison.loadCounts).not.toHaveBeenCalled();
      expectComparisonStatus('unavailable');
    });

    it('counts the selection with the params that loaded the histogram and stacks it first', async () => {
      const comparison = createComparison();
      const { props } = await mountHistogramComparison(comparison);

      expectComparisonStatus('loading');

      await loadHistogram();

      expect(comparison.loadCounts).toHaveBeenCalledWith({
        fetchParams: props.fetchParams,
        timeField: '@timestamp',
        timeColumn: 'timestamp',
        interval: '30 minute',
        signal: expect.any(AbortSignal),
      });
      expectComparisonStatus('applied');
      const { accessors, table } = lensLayer();
      expect(accessors).toEqual(['overlay', 'remainder']);
      expect(table?.rows[0]).toEqual({ timestamp: 1, results: 10, overlay: 3, remainder: 7 });
    });

    it('does not treat the comparison render as a histogram load', async () => {
      const comparison = createComparison();
      const onTotalHitsChange = jest.fn();
      const onChartLoad = jest.fn();
      const { renderChart } = await mountHistogramComparison(comparison);
      renderChart({ onTotalHitsChange, onChartLoad });
      // Lens keeps calling the `onLoad` it was mounted with, including for the comparison render.
      const { onLoad } = lastLensProps();
      const lensRequests = new RequestAdapter();
      lensRequests.start('Visualization', { id: 'histogram' }).ok({ json: { took: 1 } });
      const adapters = histogramAdapters();
      adapters.requests = lensRequests;

      await act(async () => {
        onLoad?.(false, adapters);
      });
      expectComparisonStatus('applied');
      expect(onChartLoad).toHaveBeenCalledTimes(1);
      const stableRequests = onChartLoad.mock.calls[0][0].adapters.requests as RequestAdapter;
      onTotalHitsChange.mockClear();
      onChartLoad.mockClear();

      lensRequests.reset();
      const comparisonRender = comparisonAdapters();
      comparisonRender.requests = lensRequests;
      await act(async () => {
        onLoad?.(true, undefined);
        onLoad?.(false, comparisonRender);
      });

      expect(comparison.loadCounts).toHaveBeenCalledTimes(1);
      expectComparisonStatus('applied');
      expect(lensLayer().accessors).toEqual(['overlay', 'remainder']);
      expect(onTotalHitsChange).not.toHaveBeenCalled();
      expect(onChartLoad).not.toHaveBeenCalled();
      expect(stableRequests.getRequests().map((request) => request.id)).toEqual(['histogram']);
    });

    it('does not adopt a comparison table delivered after the comparison is cleared', async () => {
      const comparison = createComparison();
      const { renderChart } = await mountHistogramComparison(comparison);
      const { onLoad } = lastLensProps();

      await act(async () => {
        onLoad?.(false, histogramAdapters());
      });
      expectComparisonStatus('applied');

      await completeComparisonRender();

      const onTotalHitsChange = jest.fn();
      const onChartLoad = jest.fn();
      renderChart({ comparison: undefined, onTotalHitsChange, onChartLoad });
      expect(editButton()).toBeDisabled();
      await act(async () => {
        onLoad?.(false, comparisonAdapters());
      });

      expect(onTotalHitsChange).not.toHaveBeenCalled();
      expect(onChartLoad).not.toHaveBeenCalled();
      expect(editButton()).toBeDisabled();

      renderChart({ comparison });
      await act(async () => {
        await comparison.loadCounts.mock.results.at(-1)?.value;
      });

      const { table } = lensLayer();
      expect(table?.columns.map((column) => column.id)).toEqual([
        'timestamp',
        'results',
        'overlay',
        'remainder',
      ]);
      expect(table?.rows[0]).toEqual({ timestamp: 1, results: 10, overlay: 3, remainder: 7 });
    });

    it('marks estimated counts as approximate even when they fit the bars', async () => {
      const comparison = { ...createComparison(), approximateReason: 'Counts similar messages.' };
      await mountHistogramComparison(comparison);

      await loadHistogram();

      expectComparisonStatus('approximate');
      await expectComparisonExplanation('Counts similar messages.');
    });

    it('marks counts capped to the bar totals as approximate', async () => {
      const comparison = { ...createComparison(), approximateReason: '' };
      comparison.loadCounts.mockResolvedValue([{ timestamp: 1, count: 15 }]);
      await mountHistogramComparison(comparison);

      await loadHistogram();

      expectComparisonStatus('approximate');
      await expectComparisonExplanation(
        'Counts are approximate. Some were higher than the bar totals and were capped to fit.'
      );
    });

    it('does not count against a table loaded for previous fetch params', async () => {
      const comparison = createComparison();
      const { props, renderChart } = await mountHistogramComparison(comparison);
      const staleOnLoad = lastLensProps().onLoad;

      renderChart({ fetchParams: { ...props.fetchParams } });
      await act(async () => {
        staleOnLoad?.(false, histogramAdapters());
      });

      expect(comparison.loadCounts).not.toHaveBeenCalled();
      expectComparisonStatus('loading');
    });

    describe('switching comparisons', () => {
      const createPendingComparison = () => ({
        ...createComparison(),
        key: 'other-pattern',
        description: 'Disk full',
        loadCounts: jest.fn<ReturnType<LoadCounts>, Parameters<LoadCounts>>(
          () => new Promise(() => {})
        ),
      });
      const switchFromApplied = async () => {
        const onChartLoad = jest.fn();
        const mounted = await mountHistogramComparison(createComparison());
        const renderChart = (overrides: Partial<UnifiedHistogramChartProps>) =>
          mounted.renderChart({ onChartLoad, ...overrides });
        renderChart({});
        await loadHistogram();
        expectComparisonStatus('applied');
        await completeComparisonRender();

        const next = createPendingComparison();
        onChartLoad.mockClear();
        await act(async () => {
          renderChart({ comparison: next });
        });
        return { props: mounted.props, next, onChartLoad, renderChart };
      };

      it('keeps the live chart while the first comparison loads', async () => {
        const { renderChart } = await mountHistogramComparison(undefined);
        await loadHistogram();
        const comparison = createPendingComparison();

        renderChart({ comparison });

        expect(comparison.loadCounts).toHaveBeenCalledTimes(1);
        expectComparisonStatus('loading');
        expect(lastLensProps().attributes).toBe(histogramAttributes);
      });

      it('draws the loaded table while the next comparison loads and counts it once', async () => {
        const { next, onChartLoad } = await switchFromApplied();

        expect(next.loadCounts).toHaveBeenCalledTimes(1);
        expectComparisonStatus('loading');
        expect(lensLayer()).toEqual({ accessors: ['results'], table: histogramTable });

        await act(async () => {
          lastLensProps().onLoad?.(true, undefined);
          lastLensProps().onLoad?.(false, histogramAdapters());
        });

        expect(next.loadCounts).toHaveBeenCalledTimes(1);
        expect(next.loadCounts.mock.calls[0][0].signal.aborted).toBe(false);
        expect(onChartLoad).not.toHaveBeenCalled();
        expect(lensLayer()).toEqual({ accessors: ['results'], table: histogramTable });
      });

      it('loads the live chart for a new fetch and counts against its table', async () => {
        const { props, next, renderChart } = await switchFromApplied();
        const fetchParams = { ...props.fetchParams };

        renderChart({ comparison: next, fetchParams });
        emitHistogramFetch(props, fetchParams);

        expect(lastLensProps().attributes).toBe(histogramAttributes);
        expect(next.loadCounts.mock.calls[0][0].signal.aborted).toBe(true);
        expect(next.loadCounts).toHaveBeenCalledTimes(1);

        await loadHistogram();

        expect(next.loadCounts).toHaveBeenCalledTimes(2);
        expect(next.loadCounts).toHaveBeenLastCalledWith(expect.objectContaining({ fetchParams }));
      });

      it('loads new attributes live without counting against the previous table', async () => {
        const { props, next } = await switchFromApplied();
        const attributes = { ...histogramAttributes };

        emitHistogramFetch(props, props.fetchParams, attributes);

        expect(lastLensProps().attributes).toBe(attributes);
        expect(next.loadCounts).toHaveBeenCalledTimes(1);
        expect(next.loadCounts.mock.calls[0][0].signal.aborted).toBe(true);
        expectComparisonStatus('loading');
      });
    });

    it('shows the selection and loading indicator before the chart actions', async () => {
      await mountHistogramComparison(createComparison());

      const badge = screen.getByTestId('unifiedHistogramComparisonBadge');
      expect(badge).toHaveTextContent('Failed login');
      expect(badge.closest('[data-toolbar-section="right"]')).toBeTruthy();
      expect(badge.closest('[data-toolbar-section="left"]')).toBeNull();
      expectComparisonStatus('loading');
      const saveButton = screen.getByTestId('unifiedHistogramSaveVisualization');
      expect(badge.compareDocumentPosition(editButton())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(badge.compareDocumentPosition(saveButton)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('reports unavailable when the histogram request fails, then applies a successful retry', async () => {
      const comparison = createComparison();
      await mountHistogramComparison(comparison);
      const lensRequests = new RequestAdapter();
      lensRequests.start('Visualization', { id: 'failed' }).error({ json: { error: true } });
      const adapters = createDefaultInspectorAdapters();
      adapters.requests = lensRequests;

      await loadHistogram(adapters);

      expect(comparison.loadCounts).not.toHaveBeenCalled();
      expectComparisonStatus('unavailable');
      await expectComparisonExplanation(
        'The comparison couldn’t be loaded. Refresh and try again. If the problem persists, check the histogram and comparison requests in Inspector.'
      );

      await loadHistogram();

      expect(comparison.loadCounts).toHaveBeenCalledTimes(1);
      expectComparisonStatus('applied');
    });

    it('reports unavailable when the histogram completes without a table', async () => {
      const comparison = createComparison();
      await mountHistogramComparison(comparison);

      await loadHistogram(createDefaultInspectorAdapters());

      expect(comparison.loadCounts).not.toHaveBeenCalled();
      expectComparisonStatus('unavailable');
    });

    it('keeps the full description and clear action for a long comparison', async () => {
      const comparison = { ...createComparison(), description: 'Failed login '.repeat(10).trim() };
      await mountHistogramComparison(comparison);

      expect(screen.getByTestId('unifiedHistogramComparisonBadge')).toHaveTextContent(
        comparison.description
      );
      await userEvent.click(screen.getByRole('button', { name: 'Clear comparison' }));

      expect(comparison.onClear).toHaveBeenCalledTimes(1);
    });

    it('does not show the badge without a comparison', async () => {
      await mountComponent({ isEsql: true });

      expect(screen.queryByTestId('unifiedHistogramComparison')).not.toBeInTheDocument();
    });

    it('disables editing while a comparison is selected and explains why', async () => {
      await mountHistogramComparison(createComparison());

      expect(editButton()).toBeDisabled();
      fireEvent.mouseOver(editButton());
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Clear the comparison to edit the visualization.'
      );
    });

    it('returns to the live chart when cleared and keeps editing disabled until it loads', async () => {
      const { renderChart } = await mountRenderedComparison();
      expect(editButton()).toBeDisabled();

      renderChart({ comparison: undefined });
      expect(lastLensProps().attributes).toBe(histogramAttributes);
      expect(editButton()).toBeDisabled();

      await loadHistogram();
      expect(editButton()).toBeEnabled();
    });

    it('enables editing immediately when a comparison never renders', async () => {
      const { renderChart } = await mountHistogramComparison(createComparison());
      expect(editButton()).toBeDisabled();

      renderChart({ comparison: undefined });

      expect(editButton()).toBeEnabled();
    });

    describe('after a refresh', () => {
      const refreshHistogram = (
        { props, renderChart }: Awaited<ReturnType<typeof mountComponent>>,
        comparison: UnifiedHistogramChartProps['comparison']
      ) => {
        const fetchParams = { ...props.fetchParams };
        renderChart({ comparison, fetchParams });
        emitHistogramFetch(props, fetchParams);
        return fetchParams;
      };

      it('enables editing after clear when the refreshed histogram already loaded', async () => {
        const comparison = createComparison();
        comparison.loadCounts
          .mockResolvedValueOnce([{ timestamp: 1, count: 3 }])
          .mockImplementationOnce(() => new Promise(() => {}));
        const mounted = await mountRenderedComparison(comparison);

        const fetchParams = refreshHistogram(mounted, comparison);
        await loadHistogram();
        expect(editButton()).toBeDisabled();

        mounted.renderChart({ comparison: undefined, fetchParams });

        expect(comparison.loadCounts).toHaveBeenCalledTimes(2);
        expect(editButton()).toBeEnabled();
      });

      it('enables editing after clear when the refreshed histogram is unavailable', async () => {
        const comparison = createComparison();
        const mounted = await mountRenderedComparison(comparison);

        const fetchParams = refreshHistogram(mounted, comparison);
        await loadHistogram(createDefaultInspectorAdapters());
        expect(editButton()).toBeDisabled();

        mounted.renderChart({ comparison: undefined, fetchParams });

        expect(editButton()).toBeEnabled();
      });
    });

    it('ignores a stale comparison completion after the plain histogram has loaded', async () => {
      const onChartLoad = jest.fn();
      const { renderChart } = await mountHistogramComparison(createComparison());
      renderChart({ onChartLoad });
      const { onLoad } = lastLensProps();
      await act(async () => {
        onLoad?.(false, histogramAdapters());
      });
      await completeComparisonRender();

      renderChart({ comparison: undefined, onChartLoad });
      await act(async () => {
        onLoad?.(false, histogramAdapters());
      });
      expect(editButton()).toBeEnabled();
      onChartLoad.mockClear();

      await act(async () => {
        onLoad?.(false, comparisonAdapters());
      });

      expect(onChartLoad).not.toHaveBeenCalled();
      expect(editButton()).toBeEnabled();
    });

    it('publishes a failed live load without its stale comparison table', async () => {
      const onChartLoad = jest.fn();
      const onTotalHitsChange = jest.fn();
      const { renderChart } = await mountRenderedComparison();

      renderChart({ comparison: undefined, onChartLoad, onTotalHitsChange });
      const lensRequests = new RequestAdapter();
      lensRequests.start('Visualization', { id: 'failed' }).error({ json: { error: true } });
      const adapters = comparisonAdapters();
      adapters.requests = lensRequests;
      const originalTables = adapters.tables;

      await loadHistogram(adapters);

      const published = onChartLoad.mock.calls.at(-1)?.[0].adapters;
      expect(onTotalHitsChange).toHaveBeenCalledWith(UnifiedHistogramFetchStatus.error, undefined);
      expect(published.requests.getRequests().map((request: { id: string }) => request.id)).toEqual(
        ['failed']
      );
      expect(published.tables).not.toBe(originalTables);
      expect(published.tables.tables).toEqual({});
      expect(originalTables.tables[layerId]).toBeDefined();
      expect(editButton()).toBeEnabled();
    });

    it('treats a histogram without a comparison as a normal load, even with columns named overlay and remainder', async () => {
      const onChartLoad = jest.fn();
      const onTotalHitsChange = jest.fn();
      const { renderChart } = await mountHistogramComparison(undefined);
      renderChart({ onChartLoad, onTotalHitsChange });

      await loadHistogram(userColumnsNamedLikeComparison());

      expect(editButton()).toBeEnabled();
      expect(onChartLoad).toHaveBeenCalled();
      expect(onTotalHitsChange).toHaveBeenCalled();
      expect(
        onChartLoad.mock.calls
          .at(-1)?.[0]
          .adapters.tables.tables[layerId].columns.map((column: { id: string }) => column.id)
      ).toEqual(['timestamp', 'results', 'overlay', 'remainder']);
    });

    it('closes the editor when a comparison starts and keeps the current chart', async () => {
      const user = userEvent.setup();
      const { props, renderChart } = await mountComponent({
        isEsql: true,
        isTransformationalESQL: true,
        dataSource: new DataViewSource(dataViewMock),
      });
      const onSuggestionEdited = jest.spyOn(props.lensVisService, 'onSuggestionEdited');
      const liveAttributes = lastLensProps().attributes;
      await user.click(editButton());
      expect(screen.getByTestId('chartConfigPanel')).toBeInTheDocument();
      expect(editButton()).toBeDisabled();

      await act(async () => {
        renderChart({ comparison: createComparison() });
      });

      expect(screen.queryByTestId('chartConfigPanel')).not.toBeInTheDocument();
      expect(lastLensProps().attributes).toBe(liveAttributes);

      renderChart({ comparison: undefined });

      expect(editButton()).toBeEnabled();
      expect(onSuggestionEdited).not.toHaveBeenCalled();
    });

    it('saves and shares the original chart while a comparison is showing', async () => {
      const user = userEvent.setup();
      const getAdditionalActions = jest.fn(() => []);
      const { renderChart } = await mountHistogramComparison(createComparison());
      await loadHistogram();
      renderChart({ getAdditionalActions });

      expect(getAdditionalActions).toHaveBeenCalled();
      expect(JSON.stringify(getAdditionalActions.mock.calls)).not.toContain('overlay');
      expect(JSON.stringify(lastLensProps().attributes)).toContain('overlay');
      lensSaveModalComponentMock.mockClear();
      await user.click(screen.getByRole('button', { name: 'Save visualization to dashboard' }));
      const saveCall = lensSaveModalComponentMock.mock.calls[0] as unknown as
        | [{ initialInput: { attributes: unknown } }]
        | undefined;
      expect(saveCall).toBeDefined();
      expect(JSON.stringify(saveCall![0].initialInput.attributes)).not.toContain('overlay');
    });
  });
});

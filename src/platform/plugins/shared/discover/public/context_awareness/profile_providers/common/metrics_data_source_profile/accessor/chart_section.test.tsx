/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { BehaviorSubject, ReplaySubject } from 'rxjs';
import { FetchStatus } from '../../../../../application/types';
import type { ExpressionRendererEvent } from '@kbn/expressions-plugin/public';
import type {
  ChartSectionProps,
  UnifiedHistogramFetch$,
  UnifiedHistogramFetch$Arguments,
  UnifiedHistogramFetchParams,
  UnifiedHistogramServices,
} from '@kbn/unified-histogram/types';
import {
  METRICS_GRID_SETTINGS_DEFAULTS,
  METRICS_GRID_SORT_DEFAULTS,
  type MetricsGridSettings,
} from '@kbn/discover-utils';
import type { MetricsSort } from '@kbn/unified-chart-section-viewer';
import { createChartSection } from './chart_section';
import type { ChartSectionConfiguration } from '../../../../types';
import { DataSourceCategory } from '../../../../profiles';
import { useAppStateSelector } from '../../../../../application/main/state_management/redux';
import type { MetricsState } from '../../../../../../common/context_awareness';
import { METRICS_DATA_SOURCE_PROFILE_ID } from '../profile';
import type { ContextAwarenessToolkit, ContextAwarenessToolkitActions } from '../../../../toolkit';
import { EMPTY_CONTEXT_AWARENESS_TOOLKIT } from '../../../../toolkit';

const mockTotalHits = {
  fetchStatus: FetchStatus.UNINITIALIZED as FetchStatus,
  result: undefined as number | undefined,
};

jest.mock('../../../../../application/main/hooks/use_data_state', () => ({
  useDataState: () => mockTotalHits,
}));

type UnifiedGridProps = ChartSectionProps & {
  actions: ContextAwarenessToolkitActions;
  breakdownField?: string;
  onBreakdownFieldChange?: (fieldName?: string) => void;
  externalServices?: {
    discoverShared?: unknown;
    dataViews?: unknown;
    notifications?: { showErrorDialog: (args: { title: string; error: Error }) => void };
    docLinks?: { links: { query: { queryESQL: string } } };
    logger?: unknown;
    featureFlags?: unknown;
  };
  gridSettings?: MetricsGridSettings;
  onGridSettingsChange?: (update: Partial<MetricsGridSettings>) => void;
  metricsSort?: MetricsSort;
  onMetricsSortChange?: (sort: MetricsSort) => void;
  getRecentlyExploredMetrics?: () => readonly string[];
  onMetricExplored?: (metricUniqueKey: string) => void;
  hasSearchResults?: boolean;
};

let unifiedGridProps: UnifiedGridProps | undefined;

jest.mock('@kbn/unified-chart-section-viewer', () => ({
  UnifiedMetricsExperienceGrid: (props: UnifiedGridProps) => {
    unifiedGridProps = props;
    return null;
  },
}));

const createFakeMetricsStateAdapter = (initialState: MetricsState) => {
  const subject = new BehaviorSubject(initialState);
  return {
    getState: () => subject.getValue(),
    getState$: () => subject.asObservable(),
    setState: (state: MetricsState) => subject.next(state),
    updateState: jest.fn((update: Partial<MetricsState>) =>
      subject.next({ ...subject.getValue(), ...update })
    ),
  };
};

const mockDispatch = jest.fn();

jest.mock('../../../../../application/main/state_management/redux', () => ({
  useAppStateSelector: jest.fn(),
  useInternalStateDispatch: () => mockDispatch,
  useCurrentTabAction: (action: unknown) => action,
  useCurrentTabDataStateContainer: () => ({ data$: { totalHits$: undefined } }),
  internalStateActions: {
    updateAppState: (payload: unknown) => ({ type: 'updateAppState', payload }),
  },
}));

const mockDiscoverShared = { __sentinel: 'discoverShared' };
const mockDataViews = { __sentinel: 'dataViews' };
const mockShowErrorDialog = jest.fn();
const mockEsqlReferenceHref = 'https://www.elastic.co/docs/reference/esql';
const mockScopedLogger = { __sentinel: 'scopedLogger' };
const mockLogger = { __sentinel: 'logger', get: jest.fn(() => mockScopedLogger) };
const mockFeatureFlags = { __sentinel: 'featureFlags' };
const mockChrome = { __sentinel: 'chrome' };
const mockStorage = {
  get: jest.fn((): unknown => null),
  set: jest.fn(),
  remove: jest.fn(),
  clear: jest.fn(),
};
// Stable references so the memoized RecentMetricsStorage instance survives re-renders.
const mockHttp = { basePath: { get: () => '' } };

jest.mock('../../../../../hooks/use_discover_services', () => ({
  useDiscoverServices: jest.fn(() => ({
    discoverShared: mockDiscoverShared,
    dataViews: mockDataViews,
    notifications: {
      showErrorDialog: mockShowErrorDialog,
    },
    docLinks: {
      links: {
        query: {
          queryESQL: mockEsqlReferenceHref,
        },
      },
    },
    logger: mockLogger,
    core: {
      featureFlags: mockFeatureFlags,
      chrome: mockChrome,
      http: mockHttp,
    },
    storage: mockStorage,
  })),
}));

const createChartSectionProps = (overrides: Partial<ChartSectionProps> = {}): ChartSectionProps => {
  const fetch$ = new ReplaySubject<UnifiedHistogramFetch$Arguments>(1) as UnifiedHistogramFetch$;

  return {
    services: {
      data: { search: { search: jest.fn() } },
      uiSettings: {},
    } as unknown as UnifiedHistogramServices,
    renderToggleActions: () => undefined,
    fetchParams: {} as unknown as UnifiedHistogramFetchParams,
    fetch$,
    isComponentVisible: true,
    isTabSelected: true,
    ...overrides,
  };
};

const renderChartSection = (overrides: Partial<ChartSectionProps> = {}) => {
  const toolkitActions: ContextAwarenessToolkitActions = {
    addFilter: jest.fn(),
  };
  const metricsStateAdapter = createFakeMetricsStateAdapter({
    ...METRICS_GRID_SETTINGS_DEFAULTS,
    ...METRICS_GRID_SORT_DEFAULTS,
  });
  const getChartSection = createChartSection();

  if (!getChartSection) {
    throw new Error('getChartSectionConfiguration was not created.');
  }

  const configFactory = getChartSection(
    () => ({ replaceDefaultChart: false }) as ChartSectionConfiguration,
    {
      context: { category: DataSourceCategory.Metrics },
      toolkit: {
        ...EMPTY_CONTEXT_AWARENESS_TOOLKIT,
        actions: toolkitActions,
        getStateAdapter: jest.fn(
          () => metricsStateAdapter
        ) as unknown as ContextAwarenessToolkit['getStateAdapter'],
      },
    }
  );

  if (!configFactory) {
    throw new Error('getChartSectionConfiguration was not created.');
  }

  const config = configFactory();

  if (!config.replaceDefaultChart) {
    throw new Error('Expected chart section configuration to replace the default chart.');
  }

  render(<>{config.renderChartSection(createChartSectionProps(overrides))}</>);

  return { toolkitActions, metricsStateAdapter };
};

describe('MetricsExperienceGridWrapper', () => {
  beforeEach(() => {
    unifiedGridProps = undefined;
    mockDispatch.mockClear();
    mockTotalHits.fetchStatus = FetchStatus.UNINITIALIZED;
    mockTotalHits.result = undefined;
    (useAppStateSelector as jest.Mock).mockImplementation((selector) =>
      selector({ breakdownField: 'host.name' })
    );
  });

  it('should not prevent default when onFilter is provided', () => {
    const onFilter = jest.fn();
    const preventDefault = jest.fn();
    const event = { preventDefault } as unknown as ExpressionRendererEvent['data'];

    renderChartSection({ onFilter });

    const gridOnFilter = unifiedGridProps?.onFilter;

    expect(gridOnFilter).toEqual(expect.any(Function));
    gridOnFilter?.(event);

    expect(onFilter).toHaveBeenCalledWith(event);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('reads breakdownField from app state and passes it through to seed dimensions', () => {
    renderChartSection();

    expect(unifiedGridProps?.breakdownField).toBe('host.name');
  });

  it('writes breakdownField changes from the grid back to app state', () => {
    renderChartSection();

    unifiedGridProps?.onBreakdownFieldChange?.(undefined);

    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'updateAppState',
      payload: { appState: { breakdownField: undefined } },
    });
  });

  it('forwards externalServices (discoverShared, dataViews, notifications, docLinks, scoped logger, featureFlags, chrome) to the metrics grid', () => {
    renderChartSection();

    expect(mockLogger.get).toHaveBeenCalledWith(METRICS_DATA_SOURCE_PROFILE_ID);
    expect(unifiedGridProps?.externalServices).toEqual({
      discoverShared: mockDiscoverShared,
      dataViews: mockDataViews,
      notifications: expect.objectContaining({
        showErrorDialog: mockShowErrorDialog,
      }),
      docLinks: expect.objectContaining({
        links: { query: { queryESQL: mockEsqlReferenceHref } },
      }),
      logger: mockScopedLogger,
      featureFlags: mockFeatureFlags,
      chrome: mockChrome,
    });
  });

  it('passes toolkit actions to UnifiedMetricsExperienceGrid', () => {
    const { toolkitActions } = renderChartSection();

    expect(unifiedGridProps?.actions).toBe(toolkitActions);
  });

  it('passes the resolved grid settings to UnifiedMetricsExperienceGrid', () => {
    renderChartSection();

    expect(unifiedGridProps?.gridSettings).toEqual(METRICS_GRID_SETTINGS_DEFAULTS);
  });

  it('updates the metrics state adapter when onGridSettingsChange is invoked', () => {
    const { metricsStateAdapter } = renderChartSection();

    act(() => {
      unifiedGridProps?.onGridSettingsChange?.({ counterAggregation: 'max' });
    });

    expect(metricsStateAdapter.updateState).toHaveBeenCalledWith({ counterAggregation: 'max' });
    expect(unifiedGridProps?.gridSettings).toEqual({
      ...METRICS_GRID_SETTINGS_DEFAULTS,
      counterAggregation: 'max',
    });
  });

  it('passes the resolved sort from the adapter default to UnifiedMetricsExperienceGrid', () => {
    renderChartSection();

    expect(unifiedGridProps?.metricsSort).toEqual({
      sortField: METRICS_GRID_SORT_DEFAULTS.sortField,
      sortDirection: METRICS_GRID_SORT_DEFAULTS.sortDirection,
    });
  });

  it('updates the metrics state adapter when onMetricsSortChange is invoked and reflects the new sort', () => {
    const { metricsStateAdapter } = renderChartSection();

    act(() => {
      unifiedGridProps?.onMetricsSortChange?.({ sortField: 'recency', sortDirection: 'desc' });
    });

    expect(metricsStateAdapter.updateState).toHaveBeenCalledWith({
      sortField: 'recency',
      sortDirection: 'desc',
    });
    expect(unifiedGridProps?.metricsSort).toEqual({ sortField: 'recency', sortDirection: 'desc' });
  });

  it('passes hasSearchResults only after the documents search finishes with rows', () => {
    mockTotalHits.fetchStatus = FetchStatus.LOADING;
    mockTotalHits.result = 4;
    renderChartSection();
    expect(unifiedGridProps?.hasSearchResults).toBe(false);

    mockTotalHits.fetchStatus = FetchStatus.COMPLETE;
    mockTotalHits.result = 0;
    renderChartSection();
    expect(unifiedGridProps?.hasSearchResults).toBe(false);

    mockTotalHits.result = 4;
    renderChartSection();
    expect(unifiedGridProps?.hasSearchResults).toBe(true);
  });

  it('surfaces the persisted recently explored snapshot and records new interactions', () => {
    mockStorage.get.mockReturnValue(['metrics-*::cpu']);

    renderChartSection();

    expect(unifiedGridProps?.getRecentlyExploredMetrics?.()).toEqual(['metrics-*::cpu']);

    act(() => {
      unifiedGridProps?.onMetricExplored?.('metrics-*::memory');
    });

    expect(mockStorage.set).toHaveBeenCalled();
  });
});

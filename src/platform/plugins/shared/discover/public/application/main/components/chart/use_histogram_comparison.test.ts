/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { RequestAdapter } from '@kbn/inspector-plugin/public';
import type { UnifiedHistogramChartProps } from '@kbn/unified-histogram';
import type {
  HistogramComparisonController,
  HistogramComparisonSelection,
} from '../../../../context_awareness/types';
import { fetchEsql } from '../../data_fetching/fetch_esql';
import { useHistogramComparison } from './use_histogram_comparison';

const mockClear = jest.fn();
const mockUiSettings = { get: jest.fn() };
const initialSelection: HistogramComparisonSelection = {
  key: 'selection',
  label: 'user * logged in',
  column: 'Pattern',
  value: 'user * logged in',
  documentQuery: 'FROM logs | WHERE MATCH(message, "user logged in")',
};
const selectionSubject = new BehaviorSubject(initialSelection);
const mockController: HistogramComparisonController = {
  selection$: selectionSubject,
  select: jest.fn(),
  clear: mockClear,
};

jest.mock('../../../../hooks/use_discover_services', () => ({
  useDiscoverServices: () => ({ data: {}, uiSettings: mockUiSettings }),
}));

jest.mock('../../../../components/scoped_services_provider', () => ({
  useScopedServices: () => ({ scopedProfilesManager: {} }),
}));

jest.mock('../../hooks/use_histogram_comparison_state', () => ({
  ...jest.requireActual('../../hooks/use_histogram_comparison_state'),
  useHistogramComparisonController: () => mockController,
}));

jest.mock('../../data_fetching/fetch_esql', () => ({
  fetchEsql: jest.fn(),
}));

const mockFetchEsql = jest.mocked(fetchEsql);

type LoadCountsParams = Parameters<
  NonNullable<UnifiedHistogramChartProps['comparison']>['loadCounts']
>[0];

const fetchParams = {
  dataSource: { kind: 'esql' },
  filters: [],
  timeRange: { from: 'now-15m', to: 'now' },
  esqlVariables: [],
  isApproximate: false,
  requestAdapter: undefined,
} as unknown as LoadCountsParams['fetchParams'];

const renderComparison = async () => {
  const hook = renderHook(() =>
    useHistogramComparison({ query: { esql: 'FROM logs' }, isHistogramComparisonAvailable: true })
  );
  await waitFor(() => expect(hook.result.current).toBeDefined());
  const loadCounts = (params: Partial<LoadCountsParams> = {}) =>
    hook.result.current?.loadCounts({
      fetchParams,
      timeField: '@timestamp',
      timeColumn: 'bucket',
      interval: '30 minute',
      signal: new AbortController().signal,
      ...params,
    });
  return { ...hook, loadCounts };
};

const trackComparisonRequests = () => {
  const requestAdapter = new RequestAdapter();
  requestAdapter.start('Table', { id: 'table' }).ok({});
  let comparisonCount = 0;
  mockFetchEsql.mockImplementation(async ({ inspectorAdapters, inspectorConfig }) => {
    inspectorAdapters?.requests
      ?.start(inspectorConfig?.title ?? '', { id: `pattern-${++comparisonCount}` })
      ?.ok({});
    return {
      records: [{ flattened: { bucket: 1, count: 3 } }],
    } as unknown as Awaited<ReturnType<typeof fetchEsql>>;
  });
  return { ...fetchParams, requestAdapter };
};

const requestNames = (adapter: RequestAdapter) =>
  adapter.getRequests().map((request) => request.name);

describe('useHistogramComparison', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    selectionSubject.next(initialSelection);
    mockFetchEsql.mockResolvedValue({
      records: [{ flattened: { 'time`bucket': 1, count: 3 } }],
    } as unknown as Awaited<ReturnType<typeof fetchEsql>>);
  });

  it('names the series generically and describes it with the selected pattern', async () => {
    const { result } = await renderComparison();

    expect(result.current?.label).toBe('Selected pattern');
    expect(result.current?.description).toBe('user * logged in');
    expect(result.current?.approximateReason).toContain('grouped under other patterns');
  });

  it('quotes the time column and field when counting the selection', async () => {
    const { loadCounts } = await renderComparison();

    const counts = await loadCounts({ timeField: '@time`stamp', timeColumn: 'time`bucket' });

    expect(mockFetchEsql.mock.lastCall?.[0].query).toEqual({
      esql:
        'FROM logs | WHERE MATCH(message, "user logged in") | STATS count = COUNT(*) BY ' +
        '`time``bucket` = BUCKET(`@time``stamp`, 30 minute)\n| LIMIT 10000',
    });
    expect(counts).toEqual([{ timestamp: 1, count: 3 }]);
  });

  it('counts the selection with the same time zone settings as the histogram', async () => {
    const { loadCounts } = await renderComparison();

    await loadCounts();

    expect(mockFetchEsql.mock.lastCall?.[0].uiSettings).toBe(mockUiSettings);
  });

  it('clears the selection through the controller', async () => {
    const { result } = await renderComparison();

    result.current?.onClear();

    expect(mockClear).toHaveBeenCalledTimes(1);
  });

  it('keeps only the current pattern comparison request', async () => {
    const trackedParams = trackComparisonRequests();
    const { loadCounts } = await renderComparison();

    await loadCounts({ fetchParams: trackedParams });
    await loadCounts({ fetchParams: trackedParams });

    expect(mockFetchEsql).toHaveBeenLastCalledWith(
      expect.objectContaining({
        inspectorAdapters: { requests: trackedParams.requestAdapter },
        inspectorConfig: {
          title: 'Pattern comparison',
          description: 'user * logged in',
        },
      })
    );
    expect(requestNames(trackedParams.requestAdapter)).toEqual(['Table', 'Pattern comparison']);
    expect(trackedParams.requestAdapter.getRequests().map((request) => request.id)).toEqual([
      'table',
      'pattern-2',
    ]);
  });

  it('removes the pattern comparison request when the selection is cleared', async () => {
    const trackedParams = trackComparisonRequests();
    const { result, loadCounts } = await renderComparison();
    await loadCounts({ fetchParams: trackedParams });

    result.current?.onClear();

    expect(requestNames(trackedParams.requestAdapter)).toEqual(['Table']);
    expect(mockClear).toHaveBeenCalledTimes(1);
  });

  it('removes the pattern comparison request when the selection changes or the hook unmounts', async () => {
    const trackedParams = trackComparisonRequests();
    const { loadCounts, unmount } = await renderComparison();
    await loadCounts({ fetchParams: trackedParams });

    act(() => {
      selectionSubject.next({ ...initialSelection, key: 'next-pattern' });
    });

    await waitFor(() => expect(requestNames(trackedParams.requestAdapter)).toEqual(['Table']));

    await loadCounts({ fetchParams: trackedParams });
    unmount();

    expect(requestNames(trackedParams.requestAdapter)).toEqual(['Table']);
  });
});

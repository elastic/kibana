/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import { useESQLQueryStats } from '@kbn/esql/public';
import type {
  HistogramComparison,
  HistogramComparisonFetchEsql,
} from '../../../../context_awareness/types';
import { fetchEsql } from '../../data_fetching/fetch_esql';
import { useHistogramComparison } from './use_histogram_comparison';

const mockData = {};
const mockUiSettings = { get: jest.fn() };
const mockScopedProfilesManager = {};
const mockInspectorAdapters = {
  requests: new RequestAdapter(),
  comparisonRequests: new RequestAdapter(),
};
const { requests, comparisonRequests } = mockInspectorAdapters;
const comparison: HistogramComparison = {
  key: 'selection',
  label: 'Selected series',
  description: 'A profile-provided comparison',
  loadCounts: jest.fn(),
  onClear: jest.fn(),
};
const comparison$ = new BehaviorSubject<HistogramComparison | undefined>(comparison);
const mockController = {
  key$: new BehaviorSubject<string | undefined>(undefined),
  getComparison$: jest.fn((_execute: HistogramComparisonFetchEsql) => comparison$),
  clear: jest.fn(),
  clearStaleSelection: jest.fn(),
};
let activeController: typeof mockController | undefined = mockController;

jest.mock('../../../../hooks/use_discover_services', () => ({
  useDiscoverServices: () => ({ data: mockData, uiSettings: mockUiSettings }),
}));

jest.mock('../../../../components/scoped_services_provider', () => ({
  useScopedServices: () => ({ scopedProfilesManager: mockScopedProfilesManager }),
}));

jest.mock('../../hooks/use_histogram_comparison_state', () => ({
  ...jest.requireActual('../../hooks/use_histogram_comparison_state'),
  useHistogramComparisonController: () => activeController,
}));

jest.mock('../../data_fetching/fetch_esql', () => ({
  fetchEsql: jest.fn(),
}));

jest.mock('../../state_management/redux', () => ({
  useCurrentTabDataStateContainer: () => ({ inspectorAdapters: mockInspectorAdapters }),
}));

const renderComparison = () =>
  renderHook(() =>
    useHistogramComparison({ query: { esql: 'FROM logs' }, isHistogramComparisonAvailable: true })
  );

const matchingQuery = { esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message)' };

describe('useHistogramComparison', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    activeController = mockController;
    requests.reset();
    comparisonRequests.reset();
    comparison$.next(comparison);
  });

  it('forwards the profile comparison without rebuilding it on rerender', () => {
    const { result, rerender } = renderComparison();
    comparisonRequests.start('Pattern comparison').ok({});
    rerender();

    expect(result.current).toBe(comparison);
    expect(mockController.getComparison$).toHaveBeenCalledTimes(1);
    expect(comparisonRequests.getRequests()).toHaveLength(1);
  });

  it('replaces only the comparison request on recount and preserves the editor request', async () => {
    renderComparison();
    requests
      .start('Table')
      .stats({
        documentsProcessed: { label: 'Documents processed', value: 95 },
        queryTime: { label: 'Query time', value: '150ms' },
      })
      .ok({});
    const { result: footer } = renderHook(() => useESQLQueryStats(true, requests));
    jest.mocked(fetchEsql).mockImplementation(async ({ inspectorAdapters }) => {
      inspectorAdapters.requests
        ?.start('Pattern comparison')
        .stats({
          documentsProcessed: { label: 'Documents processed', value: 34 },
          queryTime: { label: 'Query time', value: '20ms' },
        })
        .ok({});
      return { records: [] };
    });
    const [execute] = mockController.getComparison$.mock.calls[0];
    const params = {
      query: { esql: 'FROM logs' },
      esqlApproximation: false,
    };
    await execute(params);
    const [first] = comparisonRequests.getRequests();
    expect(first).toBeDefined();
    await execute(params);
    expect(comparisonRequests.getRequests()).toHaveLength(1);
    expect(comparisonRequests.getRequests()[0].id).not.toBe(first.id);
    expect(footer.current).toEqual({ totalDocumentsProcessed: 95, durationInMs: '150ms' });
  });

  it('removes the previous requests when a row clears the selection', () => {
    const { result } = renderComparison();
    comparisonRequests.start('Pattern comparison').ok({});
    act(() => comparison$.next(undefined));
    expect(result.current).toBeUndefined();
    expect(comparisonRequests.getRequests()).toHaveLength(0);
  });

  it('checks the previous controller when the profile stops providing one', () => {
    const { rerender } = renderHook(
      ({ query }: { query: { esql: string } | undefined }) =>
        useHistogramComparison({ query, isHistogramComparisonAvailable: true }),
      { initialProps: { query: matchingQuery } }
    );
    expect(mockController.clearStaleSelection).toHaveBeenCalledWith(
      expect.objectContaining({ query: matchingQuery })
    );

    const changedQuery = { esql: 'FROM logs | STATS count = COUNT(*)' };
    activeController = undefined;
    rerender({ query: changedQuery });

    expect(mockController.clearStaleSelection).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: changedQuery })
    );
    expect(mockController.clear).not.toHaveBeenCalled();
  });

  it('clears the stored selection on unmount and keeps it when the controller changes', () => {
    const nextController = {
      ...mockController,
      clear: jest.fn(),
      clearStaleSelection: jest.fn(),
    };
    const { rerender, unmount } = renderHook(
      ({ query }: { query: { esql: string } }) =>
        useHistogramComparison({ query, isHistogramComparisonAvailable: true }),
      { initialProps: { query: matchingQuery } }
    );

    activeController = nextController;
    rerender({ query: matchingQuery });

    expect(mockController.clear).not.toHaveBeenCalled();
    expect(nextController.clear).not.toHaveBeenCalled();
    unmount();
    expect(nextController.clear).toHaveBeenCalledTimes(1);
    expect(mockController.clear).not.toHaveBeenCalled();
  });

  it('cleans up each comparison on replacement or unmount', () => {
    const { unmount } = renderComparison();
    const previous = comparisonRequests.start('Previous');
    act(() => comparison$.next({ ...comparison, key: 'next' }));
    expect(comparisonRequests.getRequests()).toHaveLength(0);
    comparisonRequests.start('Next').ok({});
    previous.ok({});
    expect(comparisonRequests.getRequests().map(({ name }) => name)).toEqual(['Next']);
    unmount();
    expect(comparisonRequests.getRequests()).toHaveLength(0);
  });
});

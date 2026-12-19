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
import type {
  HistogramComparison,
  HistogramComparisonFetchEsql,
} from '../../../../context_awareness/types';
import { fetchEsql } from '../../data_fetching/fetch_esql';
import { useHistogramComparison } from './use_histogram_comparison';

const mockData = {};
const mockUiSettings = { get: jest.fn() };
const mockScopedProfilesManager = {};
const comparison: HistogramComparison = {
  key: 'selection',
  label: 'Selected series',
  description: 'A profile-provided comparison',
  loadCounts: jest.fn(),
  onClear: jest.fn(),
  removeRequests: jest.fn(),
};
const comparison$ = new BehaviorSubject<HistogramComparison | undefined>(comparison);
const mockController = {
  getComparison$: jest.fn((_execute: HistogramComparisonFetchEsql) => comparison$),
};

jest.mock('../../../../hooks/use_discover_services', () => ({
  useDiscoverServices: () => ({ data: mockData, uiSettings: mockUiSettings }),
}));

jest.mock('../../../../components/scoped_services_provider', () => ({
  useScopedServices: () => ({ scopedProfilesManager: mockScopedProfilesManager }),
}));

jest.mock('../../hooks/use_histogram_comparison_state', () => ({
  ...jest.requireActual('../../hooks/use_histogram_comparison_state'),
  useHistogramComparisonController: () => mockController,
}));

jest.mock('../../data_fetching/fetch_esql', () => ({
  fetchEsql: jest.fn(),
}));

const renderComparison = () =>
  renderHook(() =>
    useHistogramComparison({ query: { esql: 'FROM logs' }, isHistogramComparisonAvailable: true })
  );

describe('useHistogramComparison', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    comparison$.next(comparison);
  });

  it('forwards the profile comparison without rebuilding it on rerender', () => {
    const { result, rerender } = renderComparison();
    rerender();

    expect(result.current).toBe(comparison);
    expect(mockController.getComparison$).toHaveBeenCalledTimes(1);
    expect(comparison.removeRequests).not.toHaveBeenCalled();
  });

  it('binds the scoped services and histogram time zone settings to the executor', async () => {
    renderComparison();
    const [execute] = mockController.getComparison$.mock.calls[0];
    const params = {
      query: { esql: 'FROM logs' },
      inspectorAdapters: {},
      esqlApproximation: false,
    };
    await execute(params);
    expect(fetchEsql).toHaveBeenCalledWith({
      ...params,
      data: mockData,
      uiSettings: mockUiSettings,
      scopedProfilesManager: mockScopedProfilesManager,
    });
  });

  it('removes the previous requests when a row clears the selection', () => {
    const { result } = renderComparison();
    act(() => comparison$.next(undefined));
    expect(result.current).toBeUndefined();
    expect(comparison.removeRequests).toHaveBeenCalledTimes(1);
  });

  it('cleans up each comparison on replacement or unmount', () => {
    const { unmount } = renderComparison();
    const next = { ...comparison, key: 'next', removeRequests: jest.fn() };
    act(() => comparison$.next(next));
    expect(comparison.removeRequests).toHaveBeenCalledTimes(1);
    expect(next.removeRequests).not.toHaveBeenCalled();
    unmount();
    expect(next.removeRequests).toHaveBeenCalledTimes(1);
  });
});

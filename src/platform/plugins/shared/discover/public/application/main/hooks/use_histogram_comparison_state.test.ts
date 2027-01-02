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
import { useHistogramComparisonKey } from './use_histogram_comparison_state';

const mockGetHistogramComparison = jest.fn();

jest.mock('../../../context_awareness', () => ({
  useProfileAccessor: () => mockGetHistogramComparison,
}));

const context = {
  query: { esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message)' },
  isHistogramComparisonAvailable: true,
};

describe('useHistogramComparisonKey', () => {
  beforeEach(() => {
    mockGetHistogramComparison.mockReset();
  });

  it('tracks only the key and releases the previous subscription when the query changes', () => {
    const key$ = new BehaviorSubject<string | undefined>(undefined);
    mockGetHistogramComparison.mockReturnValue(() => ({ key$ }));
    const { result, rerender } = renderHook(useHistogramComparisonKey, { initialProps: context });
    expect(result.current).toBeUndefined();
    act(() => key$.next('first'));
    expect(result.current).toBe('first');
    act(() => key$.next('second'));
    expect(result.current).toBe('second');
    act(() => key$.next(undefined));
    expect(result.current).toBeUndefined();
    mockGetHistogramComparison.mockReturnValue(() => undefined);
    rerender({ ...context, query: { esql: 'FROM logs' } });
    expect(key$.observed).toBe(false);
  });

  it('returns no key when no profile returns a controller', () => {
    mockGetHistogramComparison.mockReturnValue(() => undefined);

    const { result } = renderHook(() => useHistogramComparisonKey(context));
    expect(result.current).toBeUndefined();
  });
});

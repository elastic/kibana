/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import { of } from 'rxjs';
import { useHistogramComparisonState } from './use_histogram_comparison_state';

const mockGetHistogramComparison = jest.fn();

jest.mock('../../../context_awareness', () => ({
  useProfileAccessor: () => mockGetHistogramComparison,
}));

const context = {
  query: { esql: 'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message)' },
  isHistogramComparisonAvailable: true,
};

describe('useHistogramComparisonState', () => {
  beforeEach(() => {
    mockGetHistogramComparison.mockReset();
  });

  it('reports query support from the controller even when nothing is selected', () => {
    mockGetHistogramComparison.mockReturnValue(() => ({ selection$: of(undefined) }));

    const { result } = renderHook(() => useHistogramComparisonState(context));

    expect(result.current.isQuerySupported).toBe(true);
    expect(result.current.selection).toBeUndefined();
  });

  it('reports the query as unsupported when no profile returns a controller', () => {
    mockGetHistogramComparison.mockReturnValue(() => undefined);

    const { result } = renderHook(() => useHistogramComparisonState(context));

    expect(result.current.isQuerySupported).toBe(false);
    expect(result.current.selection).toBeUndefined();
  });
});

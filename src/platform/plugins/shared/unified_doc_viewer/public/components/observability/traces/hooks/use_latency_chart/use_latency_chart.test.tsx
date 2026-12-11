/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { renderHook, waitFor } from '@testing-library/react';
import { getUnifiedDocViewerServices } from '../../../../../plugin';
import { useLatencyChart } from '.';

jest.mock('../../../../../plugin', () => ({
  getUnifiedDocViewerServices: jest.fn(),
}));

const mockFetchTransaction = jest.fn();
const mockFetchSpan = jest.fn();
const mockAddDanger = jest.fn();
const mockGetById = jest.fn((id: string) => {
  if (id === 'observability-traces-fetch-latency-overall-transaction-distribution') {
    return { fetchLatencyOverallTransactionDistribution: mockFetchTransaction };
  }
  if (id === 'observability-traces-fetch-latency-overall-span-distribution') {
    return { fetchLatencyOverallSpanDistribution: mockFetchSpan };
  }
  return undefined;
});
const mockTheme = {
  colors: { vis: { euiColorVis1: 'euiColorVis1' } },
} as EuiThemeComputed;

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useEuiTheme: () => ({ euiTheme: mockTheme }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  (getUnifiedDocViewerServices as jest.Mock).mockReturnValue({
    core: { notifications: { toasts: { addDanger: mockAddDanger } } },
    data: {
      query: {
        timefilter: {
          timefilter: {
            getAbsoluteTime: () => ({
              from: '2023-01-01T00:00:00.000Z',
              to: '2023-01-01T01:00:00.000Z',
            }),
          },
        },
      },
    },
    discoverShared: { features: { registry: { getById: mockGetById } } },
  });
});

describe('useLatencyChart', () => {
  it('fetches span distribution through the registered feature', async () => {
    mockFetchSpan.mockResolvedValue({
      overallHistogram: [{ x: 1, y: 2 }],
      percentileThresholdValue: 456,
    });
    const { result } = renderHook(() =>
      useLatencyChart({ spanName: 'test-span', serviceName: 'test-service', isOtelSpan: true })
    );

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(mockFetchSpan).toHaveBeenCalledWith(
      {
        spanName: 'test-span',
        serviceName: 'test-service',
        isOtel: true,
        start: '2023-01-01T00:00:00.000Z',
        end: '2023-01-01T01:00:00.000Z',
      },
      expect.any(AbortSignal)
    );
    expect(result.current.data?.distributionChartData).toHaveLength(1);
    expect(result.current.data?.percentileThresholdValue).toBe(456);
    expect(result.current.hasError).toBe(false);
  });

  it('fetches transaction distribution through the registered feature', async () => {
    mockFetchTransaction.mockResolvedValue({
      overallHistogram: [{ x: 1, y: 2 }],
      percentileThresholdValue: 123,
    });
    const { result } = renderHook(() =>
      useLatencyChart({
        transactionName: 'test-name',
        transactionType: 'test-type',
        serviceName: 'test-service',
      })
    );

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(mockFetchTransaction).toHaveBeenCalledWith(
      {
        transactionName: 'test-name',
        transactionType: 'test-type',
        serviceName: 'test-service',
        start: '2023-01-01T00:00:00.000Z',
        end: '2023-01-01T01:00:00.000Z',
      },
      expect.any(AbortSignal)
    );
    expect(result.current.data?.distributionChartData).toHaveLength(1);
    expect(result.current.data?.percentileThresholdValue).toBe(123);
    expect(result.current.hasError).toBe(false);
  });

  it('does not fetch without a service name', async () => {
    const { result } = renderHook(() => useLatencyChart({ spanName: 'test-span' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeUndefined();
    expect(mockFetchSpan).not.toHaveBeenCalled();
  });

  it('returns undefined when the feature is not registered', async () => {
    mockGetById.mockReturnValueOnce(undefined);
    const { result } = renderHook(() =>
      useLatencyChart({
        transactionName: 'test-name',
        transactionType: 'test-type',
        serviceName: 'test-service',
      })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeUndefined();
    expect(mockFetchTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['span', { spanName: 'test-span', serviceName: 'test-service' }, mockFetchSpan],
    [
      'transaction',
      { transactionName: 'test-name', transactionType: 'test-type', serviceName: 'test-service' },
      mockFetchTransaction,
    ],
  ])('shows a toast when the %s feature fails', async (_name, params, fetch) => {
    fetch.mockRejectedValue(new Error('Fetch error'));
    const { result } = renderHook(() => useLatencyChart(params));
    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(mockAddDanger).toHaveBeenCalledWith({
      title: 'An error occurred while fetching the latency histogram',
      text: 'Fetch error',
    });
  });
});

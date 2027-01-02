/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { useAiopsAppContext } from '../../../hooks/use_aiops_app_context';
import { useMinimumTimeRange } from './use_minimum_time_range';

jest.mock('../../../hooks/use_aiops_app_context');
jest.mock('@kbn/ml-local-storage', () => ({
  useStorage: () => ['No minimum', jest.fn()],
}));

const data = dataPluginMock.createStartContract();
const hour = 60 * 60 * 1000;
const week = 7 * 24 * hour;

describe('useMinimumTimeRange', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useAiopsAppContext).mockReturnValue({
      data,
      searchSessionId: 'dashboard-session',
    } as unknown as ReturnType<typeof useAiopsAppContext>);
  });

  it('widens the time range with the index bounds from a session search', async () => {
    const from = 1_700_000_000_000;
    const to = from + hour;
    jest.mocked(data.search.dsl).mockResolvedValue({
      rawResponse: {
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
        hits: { hits: [] },
        aggregations: {
          earliest: { value: from - 4 * week },
          latest: { value: to + 24 * hour },
        },
      },
    });

    const { result } = renderHook(() => useMinimumTimeRange());
    const range = await result.current.getMinimumTimeRange(
      'logs-*',
      '@timestamp',
      { from, to },
      '1 week',
      { match_all: {} },
      undefined
    );

    expect(range).toEqual({ from: to - week, to, useSubAgg: true });
    expect(data.search.dsl).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'logs-*',
        size: 0,
        aggs: {
          earliest: { min: { field: '@timestamp' } },
          latest: { max: { field: '@timestamp' } },
        },
      }),
      expect.objectContaining({ sessionId: 'dashboard-session' })
    );
  });
});

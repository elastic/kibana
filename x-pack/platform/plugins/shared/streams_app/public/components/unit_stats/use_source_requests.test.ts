/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { createFixtureUnitStatsClient } from '../../services/unit_stats_client/fixture_unit_stats_client';
import type { UnitStatsClient } from '../../services/unit_stats_client/types';
import { useSourceRequests } from './use_source_requests';

const mockUseStreamsAppFetch = jest.fn();
const mockCreateUnitStatsClient = jest.fn();

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    dependencies: { start: { streams: { streamsRepositoryClient: { fetch: jest.fn() } } } },
  }),
}));
jest.mock('../../hooks/use_unit_id', () => ({ useUnitId: () => 'unit-001' }));
jest.mock('../../hooks/use_streams_app_fetch', () => ({
  useStreamsAppFetch: (...args: unknown[]) => mockUseStreamsAppFetch(...args),
}));
jest.mock('../../services/unit_stats_client/unit_stats_client', () => ({
  createUnitStatsClient: (...args: unknown[]) => mockCreateUnitStatsClient(...args),
}));

const START = Date.parse('2026-11-16T19:00:00.000Z');
const END = Date.parse('2026-11-16T20:00:00.000Z');

const runFetch = async (client: UnitStatsClient, sourceId = 'otlp-input') => {
  mockCreateUnitStatsClient.mockReturnValue(client);
  renderHook(() => useSourceRequests(sourceId));
  const [fetchFn] = mockUseStreamsAppFetch.mock.calls[0];
  return fetchFn({ signal: new AbortController().signal, timeState: { start: START, end: END } });
};

describe('useSourceRequests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseStreamsAppFetch.mockReturnValue({ value: undefined, loading: false });
  });

  it('asks for the one source, with its requests series, over the range of the time picker', async () => {
    const client: UnitStatsClient = {
      fetchStats: jest.fn(createFixtureUnitStatsClient({ scenario: 'sourceFailures' }).fetchStats),
    };

    const value = await runFetch(client);

    expect(client.fetchStats).toHaveBeenCalledWith(
      {
        components: [{ kind: 'source', id: 'otlp-input', include: { requests_series: true } }],
        window: {
          kind: 'range',
          start: '2026-11-16T19:00:00.000Z',
          end: '2026-11-16T20:00:00.000Z',
        },
      },
      { signal: expect.any(AbortSignal) }
    );
    expect(value.stats.requests.failed.authentication.percentage).toBe(100);

    const [, , options] = mockUseStreamsAppFetch.mock.calls[0];
    expect(options).toEqual({ withTimeRange: true, withRefresh: true, disableToastOnError: true });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import { useApiClient } from '../../../hooks/use_api_client';
import { useEnvironment } from '../../../hooks/use_environment';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useMobileKuery } from '../mobile_overview/use_mobile_kuery';
import { useMobileCrashGroup } from './use_mobile_crash_group';
import { useMobileCrashGroups } from './use_mobile_crash_groups';

jest.mock('../../../hooks/use_api_client');
jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_mobile_filters');
jest.mock('../mobile_overview/use_mobile_kuery');
jest.mock('../../../hooks/use_query_param');
jest.mock('../../../hooks/use_time_range');

const fetch = jest.fn();
const LIST = {
  crashGroups: [{ fingerprint: 'npe' }],
  releases: [],
  osNames: [],
  environments: [],
  isPartial: false,
};
const DETAIL = { latestCrash: null, isPartial: false };

const mockMobileFilters = (param: string | undefined) =>
  jest.mocked(useMobileFilters).mockReturnValue({
    filters: {},
    param,
    setFilter: jest.fn(),
    setFilters: jest.fn(),
    clearFilters: jest.fn(),
    hasActiveFilters: param !== undefined,
  });

beforeEach(() => {
  mockMobileFilters(undefined);
  fetch
    .mockReset()
    .mockImplementation(async (endpoint: string) =>
      endpoint.endsWith('{fingerprint}') ? DETAIL : LIST
    );
  jest
    .mocked(useApiClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof useApiClient>);
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: '2021-01-18T12:00:00.000Z', rangeTo: '2021-01-18T13:00:00.000Z' },
    isTimeRangeInUrl: true,
    setTimeRange: jest.fn(),
  });
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: undefined, setEnvironment: jest.fn() });
  jest.mocked(useQueryParam).mockReturnValue({ value: undefined, setValue: jest.fn() });
  jest.mocked(useMobileKuery).mockReturnValue({ kuery: undefined, setKuery: jest.fn() });
});

describe('useMobileCrashGroups', () => {
  it("shows no rows of the last filters from the render the filters change in, but keeps them for the flyout's header", async () => {
    const { result, rerender } = renderHook(() => useMobileCrashGroups('trailmap-android'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    mockMobileFilters('!((release))');
    rerender();

    expect(result.current.isLoading).toBe(true);
    expect(result.current.response).toBeUndefined();
    expect(result.current.lastResponse).toBe(LIST);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it('asks for the crashes by default, and for the freezes when the tab groups them', async () => {
    const { result, rerender } = renderHook(
      ({ kind }: { kind?: CrashGroupKind }) => useMobileCrashGroups('trailmap-android', kind),
      { initialProps: {} }
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(fetch.mock.calls.at(-1)?.[1].params.query).toEqual(
      expect.objectContaining({ kind: 'crashes' })
    );

    rerender({ kind: 'freezes' });

    // Never a frame with the crash groups under the freeze toggle.
    expect(result.current.response).toBeUndefined();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(fetch.mock.calls.at(-1)?.[1].params.query).toEqual(
      expect.objectContaining({ kind: 'freezes' })
    );
  });
});

describe('the Crashes tab query', () => {
  it("sends the Crashes tab's own query with the list and the detail", async () => {
    jest
      .mocked(useMobileKuery)
      .mockImplementation((tab) => ({
        kuery: tab === 'crashes' ? 'kind : "crash"' : undefined,
        setKuery: jest.fn(),
      }));

    const list = renderHook(() => useMobileCrashGroups('trailmap-android'));
    await waitFor(() => expect(list.result.current.isLoading).toBe(false));
    expect(fetch.mock.calls.at(-1)?.[1].params.query.kuery).toBe('kind : "crash"');

    const detail = renderHook(() => useMobileCrashGroup('trailmap-android', 'npe'));
    await waitFor(() => expect(detail.result.current.detail).toBe(DETAIL));
    expect(fetch.mock.calls.at(-1)?.[1].params.query.kuery).toBe('kind : "crash"');
  });
});

describe('useMobileCrashGroup', () => {
  it('shows no detail of the last group from the render the group changes in', async () => {
    const { result, rerender } = renderHook(
      ({ fingerprint }) => useMobileCrashGroup('trailmap-android', fingerprint),
      { initialProps: { fingerprint: 'npe' } }
    );
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));

    rerender({ fingerprint: 'oom' });

    // Back or Forward with the flyout open: never a frame with the other group's detail.
    expect(result.current.isLoading).toBe(true);
    expect(result.current.detail).toBeUndefined();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('{fingerprint}'),
      expect.objectContaining({
        params: expect.objectContaining({
          path: { serviceName: 'trailmap-android', fingerprint: 'oom' },
        }),
      })
    );
  });

  const lastQuery = () => fetch.mock.calls.at(-1)?.[1].params.query;

  it("sends what the group is, a freeze group's detail fetched again from the crash one's", async () => {
    const { result, rerender } = renderHook(
      ({ kind }: { kind?: CrashGroupKind }) => useMobileCrashGroup('trailmap-android', 'npe', kind),
      { initialProps: {} }
    );
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));
    expect(lastQuery()).toEqual(expect.objectContaining({ kind: 'crashes' }));

    rerender({ kind: 'freezes' });

    expect(result.current.detail).toBeUndefined();
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));
    expect(lastQuery()).toEqual(expect.objectContaining({ kind: 'freezes' }));
  });
});

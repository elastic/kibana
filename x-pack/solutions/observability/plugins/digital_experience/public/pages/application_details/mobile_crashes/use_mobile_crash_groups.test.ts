/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { MAX_CRASH_TYPE_LENGTH } from '../../../../common/mobile/crash_fingerprint';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import { useApiClient } from '../../../hooks/use_api_client';
import { useEnvironment } from '../../../hooks/use_environment';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useMobileCrashGroup } from './use_mobile_crash_group';
import { useMobileCrashGroups } from './use_mobile_crash_groups';

jest.mock('../../../hooks/use_api_client');
jest.mock('../../../hooks/use_environment');
jest.mock('../../../hooks/use_mobile_filters');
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
      ({ kind }: { kind?: CrashGroupKind }) =>
        useMobileCrashGroup('trailmap-android', 'npe', undefined, kind),
      { initialProps: {} }
    );
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));
    expect(lastQuery()).toEqual(expect.objectContaining({ kind: 'crashes' }));

    rerender({ kind: 'freezes' });

    expect(result.current.detail).toBeUndefined();
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));
    expect(lastQuery()).toEqual(expect.objectContaining({ kind: 'freezes' }));
  });

  it('sends the known type of the group', async () => {
    const { result } = renderHook(() =>
      useMobileCrashGroup('trailmap-android', 'npe', 'java.lang.NullPointerException')
    );
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));

    expect(lastQuery()).toEqual(
      expect.objectContaining({ crashType: 'java.lang.NullPointerException' })
    );
  });

  it('sends an empty type for a group known to have none, which the route reads as none', async () => {
    const { result } = renderHook(() => useMobileCrashGroup('trailmap-android', 'npe', null));
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));

    expect(lastQuery()).toEqual(expect.objectContaining({ crashType: '' }));
  });

  it('omits crashType when the known type exceeds MAX_CRASH_TYPE_LENGTH', async () => {
    const atLimit = 'a'.repeat(MAX_CRASH_TYPE_LENGTH);
    const { result: limitResult } = renderHook(() =>
      useMobileCrashGroup('trailmap-android', 'npe', atLimit)
    );
    await waitFor(() => expect(limitResult.current.detail).toBe(DETAIL));
    expect(lastQuery()).toEqual(expect.objectContaining({ crashType: atLimit }));

    const overLimit = 'a'.repeat(MAX_CRASH_TYPE_LENGTH + 1);
    const { result: overResult } = renderHook(() =>
      useMobileCrashGroup('trailmap-android', 'oom', overLimit)
    );
    await waitFor(() => expect(overResult.current.detail).toBe(DETAIL));
    expect(lastQuery()).not.toHaveProperty('crashType');
  });

  it("sends no type while the list hasn't loaded, nor fetches again when it has", async () => {
    const { result, rerender } = renderHook(
      ({ crashType }) => useMobileCrashGroup('trailmap-android', 'npe', crashType),
      { initialProps: { crashType: undefined as string | undefined } }
    );
    await waitFor(() => expect(result.current.detail).toBe(DETAIL));
    expect(lastQuery()).not.toHaveProperty('crashType');

    rerender({ crashType: 'java.lang.NullPointerException' });

    expect(result.current.detail).toBe(DETAIL);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

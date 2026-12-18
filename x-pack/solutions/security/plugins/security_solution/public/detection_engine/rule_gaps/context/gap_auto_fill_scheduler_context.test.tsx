/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook } from '@testing-library/react';
import type { GapAutoFillSchedulerResponse } from '../types';
import {
  useFindGapAutoFillSchedulerLogs,
  useGetGapAutoFillScheduler,
} from '../api/hooks/use_gap_auto_fill_scheduler';
import { useGapAutoFillCapabilities } from '../logic/use_gap_auto_fill_capabilities';
import {
  GapAutoFillSchedulerProvider,
  useGapAutoFillSchedulerContext,
} from './gap_auto_fill_scheduler_context';

jest.mock('../api/hooks/use_gap_auto_fill_scheduler');
jest.mock('../logic/use_gap_auto_fill_capabilities');

const mockUseGetGapAutoFillScheduler = useGetGapAutoFillScheduler as jest.Mock;
const mockUseFindGapAutoFillSchedulerLogs = useFindGapAutoFillSchedulerLogs as jest.Mock;
const mockUseGapAutoFillCapabilities = useGapAutoFillCapabilities as jest.Mock;

const scheduler: GapAutoFillSchedulerResponse = {
  id: 'security-solution-gap-auto-fill-scheduler-default',
  name: 'Security Solution Gap Auto Fill Scheduler',
  enabled: true,
  gapFillRange: 'now-90d',
  maxBackfills: 100,
  numRetries: 3,
  schedule: { interval: '2m' },
  scope: ['security_solution'],
  ruleTypes: [{ type: 'siem.queryRule', consumer: 'siem' }],
  excludedReasons: ['rule_disabled'],
  createdBy: 'elastic',
  updatedBy: 'elastic',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const fetchError = (status: number) =>
  Object.assign(new Error(`status ${status}`), {
    name: 'HttpFetchError',
    request: {},
    response: { status },
  });

const renderContext = () =>
  renderHook(() => useGapAutoFillSchedulerContext(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <GapAutoFillSchedulerProvider>{children}</GapAutoFillSchedulerProvider>
    ),
  });

describe('GapAutoFillSchedulerProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseGapAutoFillCapabilities.mockReturnValue({
      canAccessGapAutoFill: true,
      canEditGapAutoFill: true,
      hasEnterpriseLicense: true,
    });
    mockUseFindGapAutoFillSchedulerLogs.mockReturnValue({ data: undefined });
  });

  it('exposes the fetched scheduler and its refetch', () => {
    const refetch = jest.fn();
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      data: scheduler,
      isLoading: false,
      isFetching: false,
      error: null,
      refetch,
    });

    const { result } = renderContext();

    expect(result.current.scheduler).toEqual(scheduler);
    expect(result.current.hasSchedulerFetchError).toBe(false);
    result.current.refetchScheduler();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('exposes no scheduler once a refetch found none, e.g. after a DELETE through the API', () => {
    // The query resolves a 404 to null, so react-query replaces the previous data with it
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      data: null,
      isLoading: false,
      isFetching: false,
      error: null,
    });

    const { result } = renderContext();

    expect(result.current.scheduler).toBeUndefined();
    expect(result.current.hasSchedulerFetchError).toBe(false);
  });

  it('keeps the previously fetched scheduler but flags the error when a refetch fails for another reason', () => {
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      data: scheduler,
      isLoading: false,
      isFetching: false,
      error: fetchError(500),
    });

    const { result } = renderContext();

    expect(result.current.scheduler).toEqual(scheduler);
    expect(result.current.hasSchedulerFetchError).toBe(true);
  });

  it('does not flag the error while the next fetch is in flight', () => {
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      data: scheduler,
      isLoading: false,
      isFetching: true,
      error: fetchError(500),
    });

    const { result } = renderContext();

    expect(result.current.hasSchedulerFetchError).toBe(false);
  });

  it('counts every settled fetch, whether it succeeded or failed', () => {
    const query = { data: scheduler, isLoading: false, isFetching: false, error: null };
    mockUseGetGapAutoFillScheduler.mockReturnValue(query);
    const { result, rerender } = renderContext();
    const countAtStart = result.current.schedulerSettleCount;

    mockUseGetGapAutoFillScheduler.mockReturnValue({ ...query, isFetching: true });
    rerender();
    expect(result.current.schedulerSettleCount).toBe(countAtStart);

    mockUseGetGapAutoFillScheduler.mockReturnValue({ ...query, isFetching: false });
    rerender();
    expect(result.current.schedulerSettleCount).toBe(countAtStart + 1);

    mockUseGetGapAutoFillScheduler.mockReturnValue({ ...query, isFetching: true });
    rerender();
    // A failure settles the query too
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      ...query,
      isFetching: false,
      error: fetchError(500),
    });
    rerender();
    expect(result.current.schedulerSettleCount).toBe(countAtStart + 2);
  });
});

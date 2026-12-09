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

  it('exposes the fetched scheduler, its refetch and when the query settled', () => {
    const refetch = jest.fn();
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      data: scheduler,
      isLoading: false,
      isFetching: false,
      error: null,
      refetch,
      dataUpdatedAt: 1000,
      errorUpdatedAt: 500,
    });

    const { result } = renderContext();

    expect(result.current.scheduler).toEqual(scheduler);
    expect(result.current.hasSchedulerFetchError).toBe(false);
    expect(result.current.schedulerSettledAt).toBe(1000);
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
      dataUpdatedAt: 2000,
      errorUpdatedAt: 0,
    });

    const { result } = renderContext();

    expect(result.current.scheduler).toBeUndefined();
    expect(result.current.hasSchedulerFetchError).toBe(false);
    expect(result.current.schedulerSettledAt).toBe(2000);
  });

  it('keeps the previously fetched scheduler but flags the error when a refetch fails for another reason', () => {
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      data: scheduler,
      isLoading: false,
      isFetching: false,
      error: fetchError(500),
      dataUpdatedAt: 1000,
      errorUpdatedAt: 3000,
    });

    const { result } = renderContext();

    expect(result.current.scheduler).toEqual(scheduler);
    expect(result.current.hasSchedulerFetchError).toBe(true);
    expect(result.current.schedulerSettledAt).toBe(3000);
  });
});

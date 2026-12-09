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

  it('drops the previously fetched scheduler once a refetch returns 404, e.g. after a DELETE through the API', () => {
    // react-query keeps the last data alongside the new error
    mockUseGetGapAutoFillScheduler.mockReturnValue({
      data: scheduler,
      isLoading: false,
      isFetching: false,
      error: fetchError(404),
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
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext, useMemo } from 'react';
import { GAP_AUTO_FILL_STATUS } from '@kbn/alerting-plugin/common';
import { invariant } from '../../../../common/utils/invariant';
import {
  useGetGapAutoFillScheduler,
  useFindGapAutoFillSchedulerLogs,
} from '../api/hooks/use_gap_auto_fill_scheduler';
import { useGapAutoFillCapabilities } from '../logic/use_gap_auto_fill_capabilities';
import type { GapAutoFillSchedulerResponse } from '../types';

interface GapAutoFillSchedulerContextValue {
  canAccessGapAutoFill: boolean;
  canEditGapAutoFill: boolean;
  hasEnterpriseLicense: boolean;

  scheduler: GapAutoFillSchedulerResponse | undefined;
  isSchedulerLoading: boolean;
  isSchedulerFetching: boolean;
  /** Fetches the scheduler again, e.g. when a dialog that writes it opens */
  refetchScheduler: () => void;
  /**
   * When the scheduler query last settled (fetched the scheduler, found none, or failed), as
   * `Date.now()`; 0 before the first result. Lets a dialog tell whether the state it shows is
   * from before or after it opened.
   */
  schedulerSettledAt: number;
  /**
   * True when the scheduler could not be fetched (not existing yet is not an error).
   * While this is set the scheduler's state is unknown, so it must not be overwritten.
   */
  hasSchedulerFetchError: boolean;

  hasErrors: boolean;
  latestErrorTimestamp: string | undefined;
  totalErrors: number;
}

const GapAutoFillSchedulerContext = createContext<GapAutoFillSchedulerContextValue | null>(null);

export const GapAutoFillSchedulerProvider = ({ children }: { children: React.ReactNode }) => {
  const { canAccessGapAutoFill, canEditGapAutoFill, hasEnterpriseLicense } =
    useGapAutoFillCapabilities();

  // Fetch scheduler data
  const {
    data: scheduler,
    isLoading: isSchedulerLoading,
    isFetching: isSchedulerFetching,
    error: schedulerError,
    refetch: refetchScheduler,
    dataUpdatedAt,
    errorUpdatedAt,
  } = useGetGapAutoFillScheduler({
    enabled: canAccessGapAutoFill,
  });

  // Fetch error logs - only if scheduler is enabled
  // We only need to know if there are ANY errors, so perPage: 1 is sufficient
  const STALE_TIME = 10 * 60 * 1000; // 10 minutes - data considered fresh, then refetch on next access
  const { data: errorLogsData } = useFindGapAutoFillSchedulerLogs({
    page: 1,
    perPage: 1,
    statuses: [GAP_AUTO_FILL_STATUS.ERROR],
    sortField: '@timestamp',
    sortDirection: 'desc',
    enabled: canAccessGapAutoFill && scheduler?.enabled === true,
    staleTime: STALE_TIME,
  });

  const value = useMemo(() => {
    const latestErrorTimestamp = errorLogsData?.data?.[0]?.timestamp;
    const totalErrors = errorLogsData?.total ?? 0;
    const hasErrors = totalErrors > 0;
    const hasSchedulerFetchError = schedulerError != null;

    return {
      canAccessGapAutoFill,
      canEditGapAutoFill,
      hasEnterpriseLicense,

      scheduler: scheduler ?? undefined,
      isSchedulerLoading,
      isSchedulerFetching,
      refetchScheduler,
      schedulerSettledAt: Math.max(dataUpdatedAt, errorUpdatedAt),
      hasSchedulerFetchError,

      hasErrors,
      latestErrorTimestamp,
      totalErrors,
    };
  }, [
    canAccessGapAutoFill,
    canEditGapAutoFill,
    hasEnterpriseLicense,
    scheduler,
    isSchedulerLoading,
    isSchedulerFetching,
    refetchScheduler,
    dataUpdatedAt,
    errorUpdatedAt,
    schedulerError,
    errorLogsData,
  ]);

  return (
    <GapAutoFillSchedulerContext.Provider value={value}>
      {children}
    </GapAutoFillSchedulerContext.Provider>
  );
};

export const useGapAutoFillSchedulerContext = (): GapAutoFillSchedulerContextValue => {
  const context = useContext(GapAutoFillSchedulerContext);
  invariant(
    context,
    'useGapAutoFillSchedulerContext must be used within a GapAutoFillSchedulerProvider'
  );
  return context;
};

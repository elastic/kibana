/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import {
  SCHEDULED_REPORTS_LIST_ENDPOINT,
  type ScheduledReport,
} from '../../../../common/types/scheduled_reports';
import { useApiClient } from '../../../hooks/use_api_client';

/** Loads the managed scheduled scorecard reports of one application in the current space. */
export const useScheduledReports = (
  serviceName: string
): {
  available: boolean | undefined;
  reports: ScheduledReport[] | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
  patchReport: (id: string, patch: Partial<ScheduledReport>) => void;
  removeReport: (id: string) => void;
} => {
  const apiClient = useApiClient();
  // Prevents an in-flight list refresh started before a local toggle/delete from overwriting it.
  const mutationEpochRef = useRef(0);

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) => {
      const fetchEpoch = mutationEpochRef.current;
      const response = await apiClient.fetch(SCHEDULED_REPORTS_LIST_ENDPOINT, {
        signal,
        params: { path: { serviceName } },
      });
      return { serviceName, fetchEpoch, ...response };
    },
    [apiClient, serviceName]
  );

  const scopedValue = value?.serviceName === serviceName ? value : undefined;
  const [localReports, setLocalReports] = useState<ScheduledReport[] | undefined>(
    scopedValue?.reports
  );

  useEffect(() => {
    if (!scopedValue) {
      setLocalReports(undefined);
      return;
    }
    if (scopedValue.fetchEpoch === mutationEpochRef.current) {
      setLocalReports(scopedValue.reports);
    }
  }, [scopedValue]);

  const patchReport = useCallback((id: string, patch: Partial<ScheduledReport>) => {
    mutationEpochRef.current += 1;
    setLocalReports((current) =>
      current?.map((report) => (report.id === id ? { ...report, ...patch } : report))
    );
  }, []);

  const removeReport = useCallback((id: string) => {
    mutationEpochRef.current += 1;
    setLocalReports((current) => current?.filter((report) => report.id !== id));
  }, []);

  return {
    available: scopedValue?.available,
    reports: scopedValue ? (localReports ?? scopedValue.reports) : undefined,
    isLoading: loading || (!scopedValue && !error),
    error,
    refresh,
    patchReport,
    removeReport,
  };
};

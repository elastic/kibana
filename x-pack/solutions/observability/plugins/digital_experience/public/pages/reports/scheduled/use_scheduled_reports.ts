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

type ReportPatch =
  | Partial<ScheduledReport>
  | ((report: ScheduledReport) => Partial<ScheduledReport>);

type PendingMutation =
  | { id: string; epoch: number; type: 'delete' }
  | { id: string; epoch: number; type: 'patch'; patch: ReportPatch };

const applyPatch = (report: ScheduledReport, patch: ReportPatch): ScheduledReport => ({
  ...report,
  ...(typeof patch === 'function' ? patch(report) : patch),
});

const applyPendingMutations = (
  reports: ScheduledReport[],
  mutations: readonly PendingMutation[]
): ScheduledReport[] => {
  let next = reports;
  for (const mutation of mutations) {
    next =
      mutation.type === 'delete'
        ? next.filter((report) => report.id !== mutation.id)
        : next.map((report) =>
            report.id === mutation.id ? applyPatch(report, mutation.patch) : report
          );
  }
  return next;
};

/** Loads the managed scheduled scorecard reports of one application in the current space. */
export const useScheduledReports = (
  serviceName: string
): {
  available: boolean | undefined;
  reports: ScheduledReport[] | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
  patchReport: (id: string, patch: ReportPatch) => void;
  removeReport: (id: string) => void;
} => {
  const apiClient = useApiClient();
  // Re-applies local toggle/delete mutations recorded after a fetch started without dropping
  // fresh server updates for other rows.
  const mutationEpochRef = useRef(0);
  const pendingMutationsRef = useRef<PendingMutation[]>([]);

  useEffect(() => {
    pendingMutationsRef.current = [];
  }, [serviceName]);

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
    const newerMutations = pendingMutationsRef.current.filter(
      (mutation) => mutation.epoch > scopedValue.fetchEpoch
    );
    pendingMutationsRef.current = newerMutations;
    setLocalReports(applyPendingMutations(scopedValue.reports, newerMutations));
  }, [scopedValue]);

  const patchReport = useCallback((id: string, patch: ReportPatch) => {
    const epoch = mutationEpochRef.current + 1;
    mutationEpochRef.current = epoch;
    pendingMutationsRef.current.push({ id, epoch, type: 'patch', patch });
    setLocalReports((current) =>
      current?.map((report) => (report.id === id ? applyPatch(report, patch) : report))
    );
  }, []);

  const removeReport = useCallback((id: string) => {
    const epoch = mutationEpochRef.current + 1;
    mutationEpochRef.current = epoch;
    pendingMutationsRef.current.push({ id, epoch, type: 'delete' });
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

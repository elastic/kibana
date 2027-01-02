/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQueries } from '@kbn/react-query';
import { ExecutionStatus, ExecutionType } from '@kbn/workflows';
import { useWorkflowsApi } from '@kbn/workflows-ui';

const DAY_MS = 24 * 60 * 60 * 1000;
const REFETCH_MS = 60_000;
/** The most failed runs of one workflow that are counted; a workflow failing more often than this reads as this many. */
export const MAX_COUNTED_FAILURES_PER_WORKFLOW = 100;

export interface FailedRunsCount {
  /** Failed and timed out production runs that started in the last 24 hours, across the workflows. */
  count: number;
  /** A lookup failed, so the count may be short. */
  isIncomplete: boolean;
  /** A workflow had as many failures as are counted, so the count is a lower bound. */
  isCapped: boolean;
}

/** Counts the failed runs, not just the latest one, of each of the workflows in the last 24 hours. */
export const useFailedRunsCount = (
  workflowIds: readonly string[],
  { enabled = true }: { enabled?: boolean } = {}
): FailedRunsCount => {
  const api = useWorkflowsApi();
  const uniqueIds = [...new Set(workflowIds)];
  const results = useQueries({
    queries: uniqueIds.map((workflowId) => ({
      queryKey: ['context_engine', 'workflow_failed_runs', workflowId],
      queryFn: async () => {
        const { results: runs } = await api.getWorkflowExecutions(workflowId, {
          executionTypes: [ExecutionType.PRODUCTION],
          statuses: [ExecutionStatus.FAILED, ExecutionStatus.TIMED_OUT],
          sortField: 'createdAt',
          sortOrder: 'desc',
          size: MAX_COUNTED_FAILURES_PER_WORKFLOW,
          omitStepRuns: true,
        });
        return runs;
      },
      enabled,
      refetchInterval: REFETCH_MS,
    })),
  });

  const since = Date.now() - DAY_MS;
  const inLastDay = (runs: Array<{ startedAt?: string }> | undefined) =>
    (runs ?? []).filter(
      ({ startedAt }) => startedAt === undefined || new Date(startedAt).getTime() >= since
    );
  return {
    // Runs come newest first, so a full page that is all within the day may have more behind it.
    isCapped: results.some(
      ({ data }) =>
        data !== undefined &&
        data.length >= MAX_COUNTED_FAILURES_PER_WORKFLOW &&
        inLastDay(data).length === data.length
    ),
    count: results.reduce((total, { data }) => total + inLastDay(data).length, 0),
    isIncomplete: results.some(({ isError }) => isError),
  };
};

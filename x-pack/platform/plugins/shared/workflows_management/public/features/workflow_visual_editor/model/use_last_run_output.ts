/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { ExecutionStatus } from '@kbn/workflows';
import { useWorkflowsApi } from '@kbn/workflows-ui';
import {
  fetchStepLatestExecution,
  STEP_LATEST_EXECUTION_STALE_TIME_MS,
  stepLatestExecutionKey,
} from './step_latest_execution';

/**
 * The output of a step's newest run, fetched once when first asked for. Nothing is returned for a
 * step that never ran, or whose newest run did not complete.
 */
export const useLastRunOutput = (
  workflowId: string | undefined,
  stepName: string | undefined
): { readonly output?: unknown } => {
  const api = useWorkflowsApi();
  const { data } = useQuery({
    queryKey: stepLatestExecutionKey(workflowId, stepName),
    queryFn: () => fetchStepLatestExecution(api, workflowId, stepName),
    enabled: Boolean(workflowId && stepName),
    staleTime: STEP_LATEST_EXECUTION_STALE_TIME_MS,
  });
  const latest = data?.results[0];
  return latest?.status === ExecutionStatus.COMPLETED ? { output: latest.output } : {};
};

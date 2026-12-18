/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useWorkflowsApi } from '@kbn/workflows-ui';
import { CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS } from '../../../hooks/polling_constants';
import { useSerialPolling } from '../../../hooks/use_serial_polling';

interface UseExecutionTreeCheckParams {
  executionId: string;
  /** Whether the execution is still running, so it can still start child executions. */
  isRunning: boolean;
  enabled: boolean;
}

/**
 * Whether the execution has a parent or child executions to show in its tree. Checks again while
 * the execution is running and has none yet; an execution never loses its relatives.
 */
export const useExecutionTreeCheck = ({
  executionId,
  isRunning,
  enabled,
}: UseExecutionTreeCheckParams): { hasRelatives: boolean } => {
  const api = useWorkflowsApi();
  const query = useQuery({
    queryKey: ['workflowExecutionTreeCheck', executionId],
    queryFn: () => api.checkExecutionTree(executionId),
    enabled,
    refetchInterval: false,
  });
  const hasRelatives = query.data?.hasRelatives ?? false;

  useSerialPolling({
    poll: () => query.refetch(),
    enabled: enabled && isRunning && query.data?.hasRelatives === false,
    immediate: false,
    intervalMs: CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS,
    pollKey: executionId,
  });

  return { hasRelatives };
};

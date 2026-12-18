/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { WorkflowExecutionTreeDto } from '@kbn/workflows';
import { isTerminalStatus } from '@kbn/workflows';
import { useWorkflowsApi } from '@kbn/workflows-ui';
import { CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS } from '../../../hooks/polling_constants';
import { useSerialPolling } from '../../../hooks/use_serial_polling';

/** Every run connected to the execution, refreshed while any run the user can see is still running. */
export const useExecutionTree = (
  executionId: string
): { tree: WorkflowExecutionTreeDto | undefined; isLoading: boolean; error: unknown } => {
  const api = useWorkflowsApi();
  const query = useQuery({
    queryKey: ['workflowExecutionTree', executionId],
    queryFn: () => api.getExecutionTree(executionId),
    refetchInterval: false,
  });

  useSerialPolling({
    poll: () => query.refetch(),
    enabled:
      query.data?.nodes.some((node) => !node.hidden && !isTerminalStatus(node.status)) ?? false,
    immediate: false,
    intervalMs: CHILD_WORKFLOW_EXECUTIONS_POLL_INTERVAL_MS,
    pollKey: executionId,
  });

  return { tree: query.data, isLoading: query.isLoading, error: query.error };
};

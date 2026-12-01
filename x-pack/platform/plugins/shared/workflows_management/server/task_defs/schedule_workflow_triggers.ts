/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { WorkflowYaml } from '@kbn/workflows';

import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

/**
 * Schedules trigger tasks for a newly created workflow.
 * Used by both createWorkflow and bulkCreateWorkflows.
 * Resolves to the reason of every trigger that could not be scheduled. The workflow is saved
 * either way, so callers report these instead of failing the write.
 */
export const scheduleWorkflowTriggers = async (params: {
  workflowId: string;
  definition: WorkflowYaml | undefined;
  enabled: boolean;
  valid: boolean;
  spaceId: string;
  scheduledRevision: string | undefined;
  shouldUpdate?: () => Promise<boolean>;
  request: KibanaRequest;
  taskScheduler: WorkflowTaskScheduler | null;
  logger: Logger;
}): Promise<string[]> => {
  const {
    workflowId,
    definition,
    enabled,
    valid,
    spaceId,
    scheduledRevision,
    shouldUpdate,
    request,
    taskScheduler,
    logger,
  } = params;
  if (!taskScheduler || !definition?.triggers || !enabled || !valid || !scheduledRevision) {
    return [];
  }

  const scheduledTriggers = definition.triggers.filter((t) => t.type === 'scheduled');
  const results = await Promise.allSettled(
    scheduledTriggers.map((trigger) =>
      taskScheduler.scheduleWorkflowTask(
        workflowId,
        spaceId,
        trigger,
        request,
        scheduledRevision,
        shouldUpdate
      )
    )
  );
  const failures: string[] = [];
  results.forEach((result) => {
    if (result.status === 'rejected') {
      logger.warn(`Failed to schedule trigger for workflow ${workflowId}: ${result.reason}`);
      failures.push(String(result.reason));
    }
  });
  return failures;
};

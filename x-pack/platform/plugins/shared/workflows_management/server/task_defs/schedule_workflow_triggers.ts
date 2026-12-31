/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { WorkflowYaml } from '@kbn/workflows';

import { getScheduleBinding, type WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

/**
 * Schedules trigger tasks for a newly created workflow.
 * Used by both createWorkflow and bulkCreateWorkflows.
 */
export const scheduleWorkflowTriggers = async (params: {
  workflowId: string;
  workflowUid?: string;
  run_as_activation_id?: string;
  definition: WorkflowYaml | undefined;
  /** What the tasks are bound to, see `computeDefinitionBinding`. */
  definitionHash: string;
  enabled: boolean;
  valid: boolean;
  spaceId: string;
  request: KibanaRequest;
  taskScheduler: WorkflowTaskScheduler | null;
  logger: Logger;
}): Promise<void> => {
  const {
    workflowId,
    definition,
    definitionHash,
    enabled,
    valid,
    spaceId,
    request,
    taskScheduler,
    logger,
  } = params;
  if (!taskScheduler || !definition?.triggers || !enabled || !valid) {
    return;
  }

  const scheduledTriggers = definition.triggers.filter((t) => t.type === 'scheduled');
  const results = await Promise.allSettled(
    scheduledTriggers.map(async (trigger) =>
      taskScheduler.scheduleWorkflowTask(
        workflowId,
        spaceId,
        trigger,
        getScheduleBinding(params, definitionHash, request)
      )
    )
  );
  results.forEach((result) => {
    if (result.status === 'rejected') {
      logger.warn(`Failed to schedule trigger for workflow ${workflowId}: ${result.reason}`);
    }
  });
};

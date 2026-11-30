/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { EsWorkflow } from '@kbn/workflows';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';

import { hasScheduledTriggers } from '../lib/schedule_utils';
import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

/**
 * Syncs scheduler state after a workflow document is saved (update path).
 * Checks that the revision written by this request is still current before updating its tasks.
 */
export const syncSchedulerAfterSave = async (params: {
  workflowId: string;
  spaceId: string;
  scheduledRevision: string | undefined;
  request: KibanaRequest;
  getWorkflow: (id: string, spaceId: string) => Promise<EsWorkflow | null>;
  shouldUpdate: () => Promise<boolean>;
  taskScheduler: WorkflowTaskScheduler;
  logger: Logger;
}): Promise<void> => {
  const {
    workflowId,
    spaceId,
    scheduledRevision,
    request,
    getWorkflow,
    shouldUpdate,
    taskScheduler,
    logger,
  } = params;

  const workflow = await getWorkflow(workflowId, spaceId);
  if (!workflow) {
    logger.warn(`syncSchedulerAfterSave: workflow ${workflowId} not found after save`);
    return;
  }
  if (!scheduledRevision || workflow.scheduledRevision !== scheduledRevision) {
    return;
  }

  const schedulable = workflow.definition && workflow.valid && workflow.enabled;
  if (!schedulable) {
    await taskScheduler.unscheduleWorkflowTasks(workflowId, shouldUpdate);
    logger.debug(
      `Removed all scheduled tasks for workflow ${workflowId} (workflow disabled or invalid)`
    );
    return;
  }

  if (!hasScheduledTriggers(workflow.definition?.triggers ?? [])) {
    await taskScheduler.unscheduleWorkflowTasks(workflowId, shouldUpdate);
    logger.debug(`Removed scheduled tasks for workflow ${workflowId} (no scheduled triggers)`);
    return;
  }

  // A scheduled run has no invoking space, so a global workflow's executions would be
  // stamped with '*' and be invisible from every space. Lift this guard once
  // elastic/security-team#17380 defines scheduled runs for managed workflows.
  if (spaceId === GLOBAL_WORKFLOW_SPACE_ID) {
    logger.warn(
      `Skipping scheduled triggers for global workflow ${workflowId}: scheduling global workflows is not supported yet (elastic/security-team#17380)`
    );
    return;
  }

  await taskScheduler.updateWorkflowTasks(workflow, spaceId, request, shouldUpdate);
  logger.debug(`Updated scheduled tasks for workflow ${workflowId}`);
};

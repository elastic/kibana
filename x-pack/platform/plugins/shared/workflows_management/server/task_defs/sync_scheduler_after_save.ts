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
import { ConcurrentScheduleUpdateError } from '../tasks/concurrent_schedule_update_error';
import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

/**
 * Syncs scheduler state after a workflow document is saved (update path).
 * Re-reads the workflow from storage via `getWorkflow` so the scheduler is always
 * programmed against the last persisted state. Under concurrent writes this
 * guarantees the scheduler reflects the latest committed document, not an
 * in-memory copy that may have been superseded.
 * A save whose yaml is no longer the stored one leaves the scheduler to the newer save, so a
 * request only ever refreshes the schedule for the yaml it saved.
 */
export const syncSchedulerAfterSave = async (params: {
  workflowId: string;
  spaceId: string;
  savedYaml: string;
  request: KibanaRequest;
  getWorkflow: (id: string, spaceId: string) => Promise<EsWorkflow | null>;
  taskScheduler: WorkflowTaskScheduler;
  logger: Logger;
}): Promise<void> => {
  const { workflowId, spaceId, savedYaml, request, getWorkflow, taskScheduler, logger } = params;

  const workflow = await getWorkflow(workflowId, spaceId);
  if (!workflow) {
    logger.warn(`syncSchedulerAfterSave: workflow ${workflowId} not found after save`);
    return;
  }
  if (workflow.yaml !== savedYaml) {
    logger.debug(`syncSchedulerAfterSave: workflow ${workflowId} was saved again, skipping sync`);
    return;
  }

  const isStillCurrent = async (): Promise<boolean> => {
    const latest = await getWorkflow(workflowId, spaceId);
    return latest?.yaml === savedYaml;
  };

  const unscheduleIfCurrent = async (logMessage: string): Promise<void> => {
    try {
      await taskScheduler.unscheduleWorkflowTasks(workflowId, { isStillCurrent });
    } catch (error) {
      if (!(error instanceof ConcurrentScheduleUpdateError)) {
        throw error;
      }
      if (!(await isStillCurrent())) {
        logger.debug(
          `syncSchedulerAfterSave: workflow ${workflowId} was saved again, skipping sync`
        );
        return;
      }
      await taskScheduler.unscheduleWorkflowTasks(workflowId, { isStillCurrent });
    }
    logger.debug(logMessage);
  };

  const schedulable = workflow.definition && workflow.valid && workflow.enabled;
  if (!schedulable) {
    await unscheduleIfCurrent(
      `Removed all scheduled tasks for workflow ${workflowId} (workflow disabled or invalid)`
    );
    return;
  }

  if (!hasScheduledTriggers(workflow.definition?.triggers ?? [])) {
    await unscheduleIfCurrent(
      `Removed scheduled tasks for workflow ${workflowId} (no scheduled triggers)`
    );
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

  try {
    await taskScheduler.updateWorkflowTasks(workflow, spaceId, request, { isStillCurrent });
  } catch (error) {
    if (!(error instanceof ConcurrentScheduleUpdateError)) {
      throw error;
    }
    // Another save modified or created the task first. If this save is still the latest, its task
    // has to replace that one. Otherwise the newer save owns the schedule.
    const latest = await getWorkflow(workflowId, spaceId);
    if (latest?.yaml !== savedYaml) {
      logger.debug(`syncSchedulerAfterSave: workflow ${workflowId} was saved again, skipping sync`);
      return;
    }
    await taskScheduler.updateWorkflowTasks(latest, spaceId, request, { isStillCurrent });
  }
  logger.debug(`Updated scheduled tasks for workflow ${workflowId}`);
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

/**
 * Unschedules tasks for deleted or disabled workflows.
 * Shared by soft delete, hard delete, and disableAllWorkflows.
 */
export const unscheduleWorkflowTasks = async (
  ids: string[],
  taskScheduler: WorkflowTaskScheduler | null,
  /** Removes each task only while this still holds when it is about to be deleted. */
  shouldRemove?: (id: string) => Promise<boolean>
): Promise<void> => {
  if (!taskScheduler || ids.length === 0) {
    return;
  }

  await (shouldRemove
    ? taskScheduler.bulkUnscheduleWorkflowTasks(ids, shouldRemove)
    : taskScheduler.bulkUnscheduleWorkflowTasks(ids));
};

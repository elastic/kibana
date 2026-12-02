/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StartServicesAccessor } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { StartPlugins } from '../../../../../plugin_contract';

/**
 * The scheduler routes read the scheduler task directly to verify which space owns it and
 * whether it matches the stored scheduler. Task manager is an optional plugin dependency,
 * but the gap auto fill scheduler cannot function without it.
 */
export const getTaskManager = async (
  getStartServices: StartServicesAccessor<StartPlugins>
): Promise<TaskManagerStartContract> => {
  const [, { taskManager }] = await getStartServices();
  if (!taskManager) {
    throw new Error('Task manager plugin is not available');
  }
  return taskManager;
};

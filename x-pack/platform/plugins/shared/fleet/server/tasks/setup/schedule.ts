/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';

import { TASK_TYPE, type SetupTaskParams } from './utils';

const DEFAULT_SETUP_TASKS: SetupTaskParams[] = [
  { type: 'backportPackagePolicyInputId' },
  { type: 'migrateComponentTemplateILMs' },
  { type: 'backfillPolicyBaseId' },
];

const UPGRADE_LATEST_PACKAGES_INTERVAL = '1h';

/**
 * Schedule the recurring upgrade of the packages that track `latest`.
 */
export async function scheduleUpgradeLatestPackagesTask(
  taskManagerStart: TaskManagerStartContract
) {
  const params: SetupTaskParams = { type: 'upgradeLatestPackages' };
  await taskManagerStart.ensureScheduled({
    id: `${TASK_TYPE}:${params.type}`,
    scope: ['fleet'],
    params,
    taskType: TASK_TYPE,
    schedule: { interval: UPGRADE_LATEST_PACKAGES_INTERVAL },
    // Startup setup has just installed the latest versions, so the first run waits a full interval
    runAt: new Date(Date.now() + 60 * 60 * 1000),
    state: {},
  });
}

/**
 * Schedule Fleet setup tasks.
 *
 * @param taskManagerStart - Task manager start contract
 * @param taskParams - Optional specific task to schedule. If not provided, schedules default setup tasks.
 */
export async function scheduleSetupTask(
  taskManagerStart: TaskManagerStartContract,
  taskParams?: SetupTaskParams
) {
  const tasksToSchedule = taskParams ? [taskParams] : DEFAULT_SETUP_TASKS;

  for (let i = 0; i < tasksToSchedule.length; i++) {
    const params = tasksToSchedule[i];
    const taskId = `${TASK_TYPE}:${params.type}`;
    await taskManagerStart.ensureScheduled({
      id: taskId,
      scope: ['fleet'],
      params,
      taskType: TASK_TYPE,
      // Stagger task execution by 3 seconds each
      runAt: new Date(Date.now() + (i + 1) * 3 * 1000),
      state: {},
    });
  }
}

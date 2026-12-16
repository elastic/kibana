/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';

export const UPGRADE_LATEST_PACKAGES_TASK_TYPE = 'fleet:upgrade_latest_packages';
const UPGRADE_LATEST_PACKAGES_TASK_ID = `${UPGRADE_LATEST_PACKAGES_TASK_TYPE}:1.0.0`;
const UPGRADE_LATEST_PACKAGES_INTERVAL_MINUTES = 60;

/**
 * Schedules the recurring upgrade of the packages that track `latest`.
 */
export const scheduleUpgradeLatestPackagesTask = async (
  taskManager: TaskManagerStartContract
): Promise<void> => {
  await taskManager.ensureScheduled({
    id: UPGRADE_LATEST_PACKAGES_TASK_ID,
    scope: ['fleet'],
    taskType: UPGRADE_LATEST_PACKAGES_TASK_TYPE,
    schedule: { interval: `${UPGRADE_LATEST_PACKAGES_INTERVAL_MINUTES}m` },
    // Startup setup has just installed the latest versions, so the first run waits a full interval.
    // runAt only applies when the task is created; later restarts keep the existing schedule
    runAt: new Date(Date.now() + UPGRADE_LATEST_PACKAGES_INTERVAL_MINUTES * 60 * 1000),
    params: {},
    state: {},
  });
};

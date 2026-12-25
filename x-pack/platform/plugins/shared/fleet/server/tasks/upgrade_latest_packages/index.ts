/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import { TaskCost } from '@kbn/task-manager-plugin/server';

import { appContextService } from '../../services/app_context';

import { runUpgradeLatestPackages } from './run_upgrade_latest_packages';
import { UPGRADE_LATEST_PACKAGES_TASK_TYPE } from './schedule';

export { UPGRADE_LATEST_PACKAGES_TASK_TYPE } from './schedule';

/**
 * Registers the recurring upgrade of the packages that track `latest` and of managed package policies.
 */
export const registerUpgradeLatestPackagesTask = (taskManager: TaskManagerSetupContract): void => {
  taskManager.registerTaskDefinitions({
    [UPGRADE_LATEST_PACKAGES_TASK_TYPE]: {
      title: 'Fleet upgrade latest packages',
      description:
        'Upgrades the packages that track the latest version and the managed package policies, as Fleet setup does.',
      // Package installs can take minutes; matches the timeout of the Fleet setup task
      timeout: '10m',
      // The task recurs every hour, so a failed run is retried by the next one
      maxAttempts: 1,
      cost: TaskCost.Normal,
      createTaskRunner: ({ signal }) => ({
        run: async () => {
          await runUpgradeLatestPackages({ signal, logger: appContextService.getLogger() });
        },
      }),
    },
  });
};

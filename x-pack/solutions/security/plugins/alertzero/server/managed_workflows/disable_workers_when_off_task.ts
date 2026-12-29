/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import {
  TaskCost,
  type TaskManagerSetupContract,
  type TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { describeErrorKind } from '../lib/describe_error';
import { disableWorkersWhenOff, type DisableWorkersWhenOffDeps } from './disable_workers_when_off';

export const DISABLE_WORKERS_WHEN_OFF_TASK_TYPE = 'alertzero:disable_workers_when_off';
const DISABLE_WORKERS_WHEN_OFF_TASK_ID = `${DISABLE_WORKERS_WHEN_OFF_TASK_TYPE}:default`;

/**
 * Registers the task that turns Workers off in spaces where AlertZero is off. It polls because
 * core has no server-side hook for a settings change.
 */
export const registerDisableWorkersWhenOffTask = ({
  taskManager,
  logger,
  getDeps,
}: {
  taskManager: TaskManagerSetupContract;
  logger: Logger;
  /** Resolves `undefined` when AlertZero did not finish starting, which skips the run. */
  getDeps: () => Promise<Omit<DisableWorkersWhenOffDeps, 'logger' | 'signal'> | undefined>;
}): void => {
  taskManager.registerTaskDefinitions({
    [DISABLE_WORKERS_WHEN_OFF_TASK_TYPE]: {
      title: 'AlertZero: turn off Workers where AlertZero is off',
      description:
        'Disables AlertZero Workers, and the threat intel workflows they use, in spaces whose AlertZero setting is off.',
      timeout: '5m',
      cost: TaskCost.Normal,
      maxAttempts: 1,
      createTaskRunner: ({ signal }) => ({
        run: async () => {
          const deps = await getDeps();
          if (deps) {
            await disableWorkersWhenOff({ ...deps, logger, signal });
          }
          return { state: {} };
        },
      }),
    },
  });
};

export const scheduleDisableWorkersWhenOffTask = async (
  taskManager: TaskManagerStartContract,
  logger: Logger
): Promise<void> => {
  try {
    await taskManager.ensureScheduled({
      id: DISABLE_WORKERS_WHEN_OFF_TASK_ID,
      taskType: DISABLE_WORKERS_WHEN_OFF_TASK_TYPE,
      schedule: { interval: '5m' },
      params: {},
      state: {},
    });
  } catch (error) {
    logger.error(
      `Could not schedule the task that turns off Workers where AlertZero is off: ${describeErrorKind(
        error
      )}`
    );
  }
};

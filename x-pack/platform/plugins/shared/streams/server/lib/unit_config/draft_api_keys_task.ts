/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import type { StreamsUnitService } from '../saved_objects/streams_unit_service';
import { combineAbortSignals } from './combine_abort_signals';

const TASK_ID = 'streams:cleanup-draft-api-keys';

export const registerDraftApiKeysCleanupTask = ({
  taskManager,
  logger,
  enabled,
  stopSignal,
  getUnitService,
}: {
  taskManager: TaskManagerSetupContract;
  logger: Logger;
  enabled: boolean;
  stopSignal: AbortSignal;
  getUnitService: () => Promise<StreamsUnitService>;
}): void => {
  taskManager.registerTaskDefinitions({
    [TASK_ID]: {
      title: 'Streams draft API key cleanup',
      description: 'Revokes expired draft keys and orphaned Streams component API keys.',
      timeout: '2m',
      cost: TaskCost.Tiny,
      priority: TaskPriority.Maintenance,
      createTaskRunner: ({ signal }) => ({
        run: async () => {
          if (!enabled) {
            return { state: {} };
          }
          const run = combineAbortSignals([signal, stopSignal]);
          try {
            const service = await getUnitService();
            const unitIds = await service.listUnitIds(run.signal);
            let failed = false;
            for (const unitId of unitIds) {
              if (run.signal.aborted) {
                return { state: {} };
              }
              try {
                if (await service.revokeStaleApiKeys(unitId, run.signal)) {
                  failed = true;
                }
              } catch (error) {
                if (run.signal.aborted) {
                  return { state: {} };
                }
                logger.error(
                  `Failed to clean up stale API keys for Streams unit [${unitId}]: ${error}`
                );
                failed = true;
              }
            }
            if (failed) {
              throw new Error('Some stale Streams API keys could not be revoked.');
            }
          } catch (error) {
            if (!run.signal.aborted) {
              throw error;
            }
          } finally {
            run.dispose();
          }
          return { state: {} };
        },
      }),
    },
  });
};

export const scheduleDraftApiKeysCleanupTask = async ({
  taskManager,
  logger,
  enabled,
}: {
  taskManager: TaskManagerStartContract;
  logger: Logger;
  enabled: boolean;
}): Promise<void> => {
  try {
    if (enabled) {
      await taskManager.ensureScheduled({
        id: TASK_ID,
        taskType: TASK_ID,
        schedule: { interval: '5m' },
        params: {},
        state: {},
      });
    } else {
      await taskManager.removeIfExists(TASK_ID);
    }
  } catch (error) {
    logger.error(`Failed to configure ${TASK_ID}: ${error}`);
  }
};

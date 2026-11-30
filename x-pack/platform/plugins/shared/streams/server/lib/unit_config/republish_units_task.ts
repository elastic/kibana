/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { EncryptionError } from '@kbn/encrypted-saved-objects-plugin/server';
import type {
  RunContext,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskCost, throwRetryableError } from '@kbn/task-manager-plugin/server';
import { StatusError } from '../streams/errors/status_error';
import { combineAbortSignals } from './combine_abort_signals';
import type { RepublishUnitOutcome } from './types';

export const REPUBLISH_UNITS_TASK_TYPE = 'streams:republish-units';
export const REPUBLISH_UNITS_TASK_ID = REPUBLISH_UNITS_TASK_TYPE;

// The distributor expects a re-issue every 30-60 minutes. The wrap key renews days before expiry.
const REPUBLISH_UNITS_INTERVAL = '30m';

export interface UnitMaintenanceService {
  listUnitIds: (signal: AbortSignal) => Promise<string[]>;
  revokeStaleApiKeys: (unitId: string, signal: AbortSignal) => Promise<boolean>;
  republishUnit: (unitId: string, signal: AbortSignal) => Promise<RepublishUnitOutcome>;
}

const isOperatorError = (error: unknown): boolean =>
  (error instanceof StatusError && error.statusCode === 503) || error instanceof EncryptionError;

export const runUnitMaintenance = async ({
  service,
  republishEnabled,
  logger,
  signal,
}: {
  service: UnitMaintenanceService;
  republishEnabled: boolean;
  logger: Logger;
  signal: AbortSignal;
}): Promise<void> => {
  const unitIds = await service.listUnitIds(signal);
  let failedCleanupCount = 0;
  let failedRepublishCount = 0;

  for (const unitId of unitIds) {
    if (signal.aborted) {
      return;
    }

    try {
      if (await service.revokeStaleApiKeys(unitId, signal)) {
        failedCleanupCount++;
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      logger.error(`Failed to clean up stale API keys for Streams unit [${unitId}]: ${error}`);
      failedCleanupCount++;
    }

    if (signal.aborted) {
      return;
    }
    if (!republishEnabled) {
      continue;
    }

    try {
      const outcome = await service.republishUnit(unitId, signal);
      if (outcome === 'resealed') {
        logger.info(`Re-sealed credentials of Streams unit [${unitId}] and republished it`);
      } else {
        logger.debug(`Republish of Streams unit [${unitId}]: ${outcome}`);
      }
    } catch (error) {
      // A stop or timeout mid-request rejects the fetch, which is not a distributor failure.
      if (signal.aborted) {
        logger.debug(`Republish of Streams unit [${unitId}] aborted: ${error}`);
        return;
      }
      const message = `Failed to republish Streams unit [${unitId}], the next run retries: ${error}`;
      // A 503 (missing key, key path or target id) or an undecryptable document needs an operator. Retrying does not help.
      if (isOperatorError(error)) {
        logger.error(message);
      } else {
        logger.warn(message);
      }
      failedRepublishCount++;
    }
  }

  if (failedCleanupCount > 0) {
    throwRetryableError(
      new Error(`Failed to clean up stale API keys for ${failedCleanupCount} Streams units`),
      true
    );
  }
  if (failedRepublishCount > 0) {
    throw new Error(
      `Failed to republish ${failedRepublishCount} of ${unitIds.length} Streams units`
    );
  }
};

/** Registers Streams maintenance under the existing republish task type. */
export const registerRepublishUnitsTask = ({
  taskManager,
  logger,
  enabled,
  republishEnabled,
  getUnitService,
  stopSignal,
}: {
  taskManager: TaskManagerSetupContract;
  logger: Logger;
  enabled: boolean;
  republishEnabled: boolean;
  getUnitService: () => Promise<UnitMaintenanceService>;
  /** Aborted when the plugin stops. Task manager aborts the run signal only on timeout. */
  stopSignal: AbortSignal;
}): void => {
  taskManager.registerTaskDefinitions({
    [REPUBLISH_UNITS_TASK_TYPE]: {
      title: 'Streams unit maintenance',
      description: 'Revokes stale Streams API keys and republishes stored units.',
      // Assumes one unit per cluster, which is what exists today. No progress state across runs.
      timeout: '2m',
      cost: TaskCost.Normal,
      createTaskRunner: ({ signal }: RunContext) => ({
        run: async () => {
          // Start removes the task when disabled, but a run can be claimed before that.
          if (!enabled) {
            return { state: {} };
          }
          const runSignal = combineAbortSignals([signal, stopSignal]);
          try {
            await runUnitMaintenance({
              service: await getUnitService(),
              republishEnabled,
              logger,
              signal: runSignal.signal,
            });
          } catch (error) {
            if (runSignal.signal.aborted) {
              logger.debug(`Streams unit republish run aborted: ${error}`);
              return { state: {} };
            }
            // A plain error keeps the recurring schedule. throwUnrecoverableError would stop the task.
            throw error;
          } finally {
            // The stop signal lives as long as the plugin, so a run must not leave a listener on it.
            runSignal.dispose();
          }
          return { state: {} };
        },
      }),
    },
  });
};

export const scheduleRepublishUnitsTask = async ({
  taskManager,
  logger,
}: {
  taskManager: TaskManagerStartContract;
  logger: Logger;
}): Promise<void> => {
  try {
    await taskManager.ensureScheduled({
      id: REPUBLISH_UNITS_TASK_ID,
      taskType: REPUBLISH_UNITS_TASK_TYPE,
      schedule: { interval: REPUBLISH_UNITS_INTERVAL },
      params: {},
      state: {},
    });
  } catch (error) {
    logger.error(`Failed to schedule ${REPUBLISH_UNITS_TASK_ID}: ${error}`);
    return;
  }

  // Picks up a rotation that happened while Kibana was down. Refused while a run is in flight.
  try {
    await taskManager.runSoon(REPUBLISH_UNITS_TASK_ID);
  } catch (error) {
    logger.debug(`Did not run ${REPUBLISH_UNITS_TASK_ID} on start: ${error}`);
  }
};

export const removeRepublishUnitsTask = async ({
  taskManager,
  logger,
}: {
  taskManager: TaskManagerStartContract;
  logger: Logger;
}): Promise<void> => {
  try {
    await taskManager.removeIfExists(REPUBLISH_UNITS_TASK_ID);
  } catch (error) {
    logger.warn(`Failed to remove ${REPUBLISH_UNITS_TASK_ID}: ${error}`);
  }
};

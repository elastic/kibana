/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { PutSLOGlobalSettingsParams, PutSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { SliIndexRounding, SliRetention } from '../../domain/models';
import { SLIIndexRoundingScheduleFull } from '../../errors';
import type { ResourceInstallState } from '../resource_install_state';
import {
  canApplyRounding,
  toDatedSliIndexRounding,
} from '../sli_rounding_schedule/rounding_schedule';
import { RESOURCES_RECONCILE_TASK_ID } from '../tasks/resources_reconcile_task/resources_reconcile_task';
import type { SLOGlobalSettingsRepository } from './slo_global_settings_repository';
import { toGlobalSettingsResponse } from './to_global_settings_response';

const SCHEDULE_FULL_MESSAGE = 'The SLI index rounding schedule is full, the rounding cannot change';

interface Params {
  repository: Pick<SLOGlobalSettingsRepository, 'getRoundingState' | 'getWithInternal' | 'save'>;
  resourceInstallState: Pick<ResourceInstallState, 'runWithInstallLock'>;
  taskManager: Pick<TaskManagerStartContract, 'runSoon'>;
  logger: Logger;
  override?: SliRetention;
  settings: PutSLOGlobalSettingsParams;
}

// Throws when the stored schedule cannot take the rounding; a missing schedule is created by the convergence.
const assertRoundingCanChange = async (
  repository: Params['repository'],
  rounding: SliIndexRounding['rounding'],
  now: Date
): Promise<void> => {
  const { internal } = await repository.getRoundingState();
  const { roundingSchedule, defaultRounding } = internal;
  if (roundingSchedule === undefined) {
    return;
  }
  const target = toDatedSliIndexRounding(rounding, defaultRounding ?? 'M');
  if (!canApplyRounding(roundingSchedule, target, now)) {
    throw new SLIIndexRoundingScheduleFull(SCHEDULE_FULL_MESSAGE);
  }
};

// Best effort: the hourly reconcile run stays the fallback.
const requestReconcileRun = async ({
  taskManager,
  logger,
}: Pick<Params, 'taskManager' | 'logger'>): Promise<void> => {
  try {
    await taskManager.runSoon(RESOURCES_RECONCILE_TASK_ID);
  } catch (err) {
    logger.debug(`Cannot run the SLO resources reconcile task now: ${err.message}`);
  }
};

/**
 * Saves the global SLO settings under the SLO resource installer lock, then converges the SLI index
 * rounding schedule toward a saved rounding before answering, so the response and any later read show
 * it. Saves nothing and throws SLOResourcesNotInstalled when the lock stays held by another process, or
 * SLIIndexRoundingScheduleFull when the schedule cannot take the rounding. When the convergence fails
 * after the save, asks the reconcile task to run soon. A kibana.yml override keeps precedence over the
 * saved SLI retention.
 */
export const updateGlobalSettings = async ({
  repository,
  resourceInstallState,
  taskManager,
  logger,
  override,
  settings,
}: Params): Promise<PutSLOGlobalSettingsResponse> => {
  let convergenceFailed = false;
  try {
    return await resourceInstallState.runWithInstallLock(async (applyRoundingSchedule) => {
      // Read under the lock and used by the convergence too, so the check and the write agree.
      const now = new Date();
      if (settings.sliIndexRounding !== undefined) {
        await assertRoundingCanChange(repository, settings.sliIndexRounding.rounding, now);
      }

      const saved = await repository.save(settings);
      if (settings.sliIndexRounding !== undefined) {
        await applyRoundingSchedule(now).catch((err) => {
          convergenceFailed = true;
          throw err;
        });
      }

      // Read after the schedule converged: the response holds the schedule that applies the saved rounding.
      const { settings: current, internal } = await repository.getWithInternal();
      return toGlobalSettingsResponse({
        stored: { ...current, ...saved },
        override,
        internal,
      });
    });
  } finally {
    // After the lock is released: a reconcile run skips while another process holds it.
    if (convergenceFailed) {
      await requestReconcileRun({ taskManager, logger });
    }
  }
};

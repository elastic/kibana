/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { PutSLOGlobalSettingsParams, PutSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import type { SliRetention } from '../../domain/models';
import type { SLOGlobalSettingsRepository } from './slo_global_settings_repository';
import { RESOURCES_RECONCILE_TASK_ID } from '../tasks/resources_reconcile_task/resources_reconcile_task';
import { toGlobalSettingsResponse } from './to_global_settings_response';

interface Params {
  repository: Pick<SLOGlobalSettingsRepository, 'getWithInternal' | 'save'>;
  taskManager: Pick<TaskManagerStartContract, 'runSoon'>;
  logger: Logger;
  override?: SliRetention;
  settings: PutSLOGlobalSettingsParams;
}

// The hourly reconcile run is the fallback when the task cannot run now.
const requestRoundingScheduleUpdate = async ({
  taskManager,
  logger,
}: Pick<Params, 'taskManager' | 'logger'>): Promise<void> => {
  try {
    await taskManager.runSoon(RESOURCES_RECONCILE_TASK_ID);
  } catch (err) {
    if (err instanceof TaskAlreadyRunningError) {
      logger.info(
        'The SLO resources reconcile task is already running, the SLI index rounding applies at its next run'
      );
      return;
    }
    logger.warn(
      `Cannot run the SLO resources reconcile task now, the SLI index rounding applies at its next run: ${err.message}`
    );
  }
};

/** Saves the global SLO settings; a kibana.yml override keeps precedence over the saved value. */
export const updateGlobalSettings = async ({
  repository,
  taskManager,
  logger,
  override,
  settings,
}: Params): Promise<PutSLOGlobalSettingsResponse> => {
  // The save leaves the installer state untouched: it is read along with the current settings.
  const [{ settings: current, internal }, saved] = await Promise.all([
    repository.getWithInternal(),
    repository.save(settings),
  ]);
  if (settings.sliIndexRounding !== undefined) {
    await requestRoundingScheduleUpdate({ taskManager, logger });
  }

  return toGlobalSettingsResponse({
    stored: { ...current, ...saved },
    override,
    internal,
  });
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PutSLOGlobalSettingsParams, PutSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import type { SliRetention } from '../../domain/models';
import type { ResourceInstallState } from '../resource_install_state';
import type { SLOGlobalSettingsRepository } from './slo_global_settings_repository';
import { toGlobalSettingsResponse } from './to_global_settings_response';

interface Params {
  repository: Pick<SLOGlobalSettingsRepository, 'getWithInternal' | 'save'>;
  resourceInstallState: Pick<ResourceInstallState, 'runWithInstallLock'>;
  override?: SliRetention;
  settings: PutSLOGlobalSettingsParams;
}

/**
 * Saves the global SLO settings under the SLO resource installer lock, then converges the SLI index
 * rounding schedule toward a saved rounding before answering, so the response and any later read show
 * it. Throws SLOResourcesNotInstalled, saving nothing, when the lock stays held by another process.
 * A kibana.yml override keeps precedence over the saved SLI retention.
 */
export const updateGlobalSettings = async ({
  repository,
  resourceInstallState,
  override,
  settings,
}: Params): Promise<PutSLOGlobalSettingsResponse> =>
  resourceInstallState.runWithInstallLock(async (applyRoundingSchedule) => {
    const saved = await repository.save(settings);
    if (settings.sliIndexRounding !== undefined) {
      await applyRoundingSchedule();
    }

    // Read after the schedule converged: the response holds the schedule that applies the saved rounding.
    const { settings: current, internal } = await repository.getWithInternal();
    return toGlobalSettingsResponse({
      stored: { ...current, ...saved },
      override,
      internal,
    });
  });

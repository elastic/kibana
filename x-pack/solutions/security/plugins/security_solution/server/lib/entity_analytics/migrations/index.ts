/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger, Logger, StartServicesAccessor } from '@kbn/core/server';
import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import type { StartPlugins } from '../../../plugin';
import { scheduleAssetCriticalityEcsCompliancyMigration } from '../asset_criticality/migrations/schedule_ecs_compliancy_migration';
import { updateAssetCriticalityMappings } from '../asset_criticality/migrations/update_asset_criticality_mappings';
import { updateRiskScoreMappings } from '../risk_score/migrations/update_risk_score_mappings';
import { cleanupLegacyRiskEngine } from '../risk_score/migrations/cleanup_previous_risk_engine';
import { createEventIngestedPipelineInAllNamespaces } from '../utils/event_ingested_pipeline';
import { installPrebuiltWatchlists } from '../watchlists/migrations/install_prebuilt_watchlists';
import { scheduleAlertEntityIdBackfill } from './backfill_alert_entity_id';
import type { ExperimentalFeatures } from '../../../../common/experimental_features';
import type { EntityAnalyticsConfig } from '../types';

export interface EntityAnalyticsMigrationsParams {
  taskManager?: TaskManagerSetupContract;
  logger: Logger;
  getStartServices: StartServicesAccessor<StartPlugins>;
  auditLogger: AuditLogger | undefined;
  kibanaVersion: string;
  experimentalFeatures?: ExperimentalFeatures;
  entityAnalyticsConfig?: EntityAnalyticsConfig;
  hasEncryptionKey: boolean;
  /** When defined, migrations are scoped to this space only. When undefined, all spaces are migrated. */
  spaceId?: string;
}

/**
 * ### How to add a new field to the risk score index and template mappings?

 * - Update the mapping object [here](../risk_score/configurations.ts)
 * - Pump the `mappingsVersion` version [here](../risk_score/configuration/saved_object_configuration.ts)
 *
 * ### How to add a new field to the asset criticality index?
 * - Update the mapping object [here](../asset_criticality/constants.ts)
 * - Pump the `ASSET_CRITICALITY_MAPPINGS_VERSIONS` version [here](../asset_criticality/constants.ts)
 *
 * ### How to update prebuilt watchlists?
 * - Update the prebuilt watchlists definitions [here](../watchlists/migrations/install_prebuilt_watchlists.ts)
 * - Pump the `PREBUILT_WATCHLISTS_VERSION` [here](../watchlists/migrations/install_prebuilt_watchlists.ts)
 */
export const scheduleEntityAnalyticsMigration = async (params: EntityAnalyticsMigrationsParams) => {
  const paramsWithScopedLogger = {
    ...params,
    logger: params.logger.get('entityAnalytics.migration'),
  };
  await createEventIngestedPipelineInAllNamespaces(paramsWithScopedLogger);
  await updateAssetCriticalityMappings(paramsWithScopedLogger);
  await scheduleAssetCriticalityEcsCompliancyMigration(paramsWithScopedLogger);
  await updateRiskScoreMappings(paramsWithScopedLogger);

  if (paramsWithScopedLogger.experimentalFeatures?.entityAnalyticsWatchlistEnabled) {
    await installPrebuiltWatchlists(paramsWithScopedLogger);
  }

  await cleanupLegacyRiskEngine(paramsWithScopedLogger);

  await scheduleAlertEntityIdBackfill(paramsWithScopedLogger);
};

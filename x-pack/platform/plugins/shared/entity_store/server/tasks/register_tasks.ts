/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';

import { registerExtractEntityTasks } from './extract_entity_task';
import { registerHistorySnapshotTask } from './history_snapshot_task';
import { registerResilienceTask } from './resilience_task';
import { registerStatusReportTask } from './status_report_task';
import { registerLegacySecurityAssetsMigrationTask } from './legacy_security_assets_migration_task';
import { registerLatestIndexMappingsMigrationTask } from './latest_index_mappings_migration_task';
import type { EntityStoreCoreSetup } from '../types';
import type { IsEntityTypeEnabled } from '../infra/feature_flags';
import {
  ALL_ENTITY_TYPES,
  FEATURE_FLAGGED_ENTITY_TYPES,
} from '../../common/domain/definitions/entity_schema';

export function registerTasks(
  taskManager: TaskManagerSetupContract,
  logger: Logger,
  core: EntityStoreCoreSetup,
  isServerless: boolean,
  isEntityTypeEnabled: IsEntityTypeEnabled
) {
  // ALL_ENTITY_TYPES includes 'generic' unconditionally. Generic entities are consumed by:
  //   - Graph (event and entity flyout visualizations, Preview since 9.4, no feature flag)
  //   - Asset Inventory (gated behind securitySolution:enableAssetInventory, tech preview)
  // Extraction is intentionally ungated because Graph has no feature flag to gate against.
  // Once both consumers reach GA, consider whether gating is still appropriate.
  // Feature-flagged types register too: a definition with no scheduled task is inert, and setup
  // runs before flags are readable, so their flags gate installation and each run instead.
  registerExtractEntityTasks({
    taskManager,
    logger,
    entityTypes: [...ALL_ENTITY_TYPES, ...FEATURE_FLAGGED_ENTITY_TYPES],
    core,
    isServerless,
    isEntityTypeEnabled,
  });
  registerHistorySnapshotTask({ taskManager, logger, core });
  registerResilienceTask({ taskManager, logger, core });
  registerStatusReportTask({ taskManager, logger, core, isServerless });
  registerLegacySecurityAssetsMigrationTask({ taskManager, logger, core });
  registerLatestIndexMappingsMigrationTask({ taskManager, logger, core });
}

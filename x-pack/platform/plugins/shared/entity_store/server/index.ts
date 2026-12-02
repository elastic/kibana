/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FeatureFlagDefinitions } from '@kbn/core-feature-flags-server';
import type { PluginInitializerContext } from '@kbn/core-plugins-server';
import { FF_MIGRATE_LEGACY_SECURITY_ASSETS, FF_CHANGE_DETECTION_ENABLED } from '../common';

export const featureFlags: FeatureFlagDefinitions = [
  {
    key: FF_MIGRATE_LEGACY_SECURITY_ASSETS,
    name: 'Migrate Entity Store legacy Security-scoped indices',
    description:
      'When enabled, existing `.entities.v2.*.security_{space}` assets may be migrated to solution-neutral names. Reads and writes stay on the old concrete index until that index is deleted. Keep this off until the upgrade path is verified on a large environment.',
    tags: ['entity-store', 'security-entity-analytics'],
    variationType: 'boolean',
    variations: [
      {
        name: 'Enabled',
        description: 'Legacy Security-scoped assets may be migrated',
        value: true,
      },
      {
        name: 'Disabled',
        description: 'Keep reads and writes on the old concrete indices',
        value: false,
      },
    ],
  },
  {
    key: FF_CHANGE_DETECTION_ENABLED,
    name: 'Entity Store change detection (experimental)',
    description:
      'Log extraction compares each extracted row with a content hash stored on the entity. Rows identical to the stored entity are skipped, and rows whose only change is a newer timestamp get a small timestamp update instead of a rewrite.',
    tags: ['entity-store', 'security-entity-analytics'],
    variationType: 'boolean',
    variations: [
      { name: 'Enabled', description: 'Skip unchanged rows, update timestamps only', value: true },
      { name: 'Disabled', description: 'Every extracted row is written', value: false },
    ],
  },
];

export type {
  EntityStoreSetupContract,
  EntityStoreStartContract,
  EntityStoreCRUDClient,
} from './types';
export type { RegisterEntityMaintainerConfig } from './tasks/entity_maintainers/types';
export type {
  RegistrableEntityDefinition,
  RegisteredEntityDefinition,
  RegisterResult,
  EntityDefinitionsClient,
} from './domain/definitions/registry';
export { EntityMaintainerTaskStatus } from './tasks/entity_maintainers/types';
export type {
  EntityUpdateClient,
  BulkObject,
  BulkObjectResponse,
  CreateEntityFromSourceRequest,
  CreateEntitiesFromSourceResult,
  CreateEntityFromSourceOutcome,
  EntityCreationRejectionReason,
  CreateEntityFromSourceRejectionReason,
} from './domain/crud';
export { isEntityTypeCreatableFromSingleDocument } from '../common/domain/definitions/creatable_from_single_document';
export type { EntityMetadataClient } from './domain/entity_metadata';
export type { RelationshipsClient } from './domain/relationships';
export type { ResolutionClient } from './domain/resolution';
export {
  NAMESPACE_PRIORITY,
  selectTarget,
  type TargetSelectionEntity,
} from './domain/resolution/target_selection';
export type { BulkDropTypeSummary } from './infra/elasticsearch/bulk_drop_aggregator';
export { formatBulkDropSummary } from './infra/elasticsearch/bulk_drop_aggregator';
export { getLatestEntitiesIndexName, getEntitiesAlias, ENTITY_LATEST } from '../common';
export { getHistorySnapshotIndexPattern } from './domain/asset_manager/history_snapshot_index';
export {
  resolveLatestEntitiesIndexName,
  resolveHistorySnapshotIndexPatterns,
} from './domain/asset_manager/resolve_entity_store_indices';
export { ENGINE_METADATA_TYPE_FIELD } from './domain/logs_extraction/query_builder_commons';
export { getFieldValue } from '../common/domain/euid/commons';
export { EngineDescriptorTypeName } from './domain/saved_objects/engine_descriptor/types';
export { EntityStoreGlobalStateTypeName } from './domain/saved_objects/global_state/types';
export { EntityStorePreferencesTypeName } from './domain/saved_objects/preferences/types';
export { EntityResolutionRuleTypeName } from './domain/resolution/rules/saved_object/constants';
export { CustomResolutionRuleTypeName } from './domain/resolution/rules/custom/constants';
export { enterpriseLicenseMiddleware } from './routes/middleware/enterprise_license';
export { checkEntityStoreIndexPrivileges } from './routes/apis/utils/check_and_format_privileges';
export {
  ENTITY_ANALYTICS_KIBANA_FEATURE_PRIVILEGES,
  ENTITY_ANALYTICS_MANAGE_KIBANA_FEATURE_PRIVILEGES,
} from './routes/constants';

export async function plugin(initializerContext: PluginInitializerContext) {
  const { EntityStorePlugin } = await import('./plugin');
  return new EntityStorePlugin(initializerContext);
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Lightweight `@kbn/entity-store/common` barrel (webpack `common` entry).
 * Keeps page-load size small: no euid / streamlang here — use `euid_helpers` or `loadEuidApi()`.
 *
 * Public API for the entity_store plugin. Exports only constants and types needed
 * on every load (including browser). For EUID translation helpers
 * (DSL/ESQL/Painless, entity types), use common/euid_helpers.
 *
 * @example
 * import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
 */

import { z, lazySchema } from '@kbn/zod/v4';

export { PLUGIN_ID } from './plugin_id';
export const PLUGIN_NAME = 'Entity Store';

export const FF_ENABLE_ENTITY_STORE_V2 = 'securitySolution:entityStoreEnableV2';

/** Cloud feature flag: when true, legacy `.entities.v2.*.security_{ns}` assets may be migrated. */
export const FF_MIGRATE_LEGACY_SECURITY_ASSETS = 'entityStore.migrateLegacySecurityAssets';

/** Cloud feature flag: master switch for dual-process log extraction (priority + non-priority). Default false. */
export const FF_DUAL_PROCESS_ENABLED = 'entityStore.dualProcess.enabled';

/** Cloud feature flag: allows the `ai_agent` entity type to be installed. Default false. */
export const FF_AI_AGENT_ENTITY_ENABLED = 'entityStore.aiAgentEntity.enabled';

export {
  ENTITY_STORE_SOURCE_INDICES_PRIVILEGES,
  ENTITY_STORE_TARGET_INDICES_PRIVILEGES,
  ENTITY_STORE_CLUSTER_PRIVILEGES,
  ENGINE_DESCRIPTOR_TYPE_NAME,
  ENGINE_DESCRIPTOR_CREATE_PRIVILEGE,
} from './privileges';

export type EntityStoreStatus = z.infer<typeof EntityStoreStatus>;
export const EntityStoreStatus = lazySchema(() =>
  z.enum(['not_installed', 'installing', 'running', 'stopped', 'error'])
);

export const API_VERSIONS = {
  public: {
    v1: '2023-10-31',
  },
  internal: {
    v2: '2',
  },
} as const;

const PUBLIC_BASE_ROUTE = '/api/security/entity_store';
const INTERNAL_BASE_ROUTE = '/internal/security/entity_store';

export const ENTITY_STORE_ROUTES = {
  public: {
    INSTALL: `${PUBLIC_BASE_ROUTE}/install`,
    UPDATE: PUBLIC_BASE_ROUTE,
    UNINSTALL: `${PUBLIC_BASE_ROUTE}/uninstall`,
    STATUS: `${PUBLIC_BASE_ROUTE}/status`,
    START: `${PUBLIC_BASE_ROUTE}/start`,
    STOP: `${PUBLIC_BASE_ROUTE}/stop`,
    UPDATE_API_KEY: `${PUBLIC_BASE_ROUTE}/update_api_key`,
    ENABLE_HISTORY_SNAPSHOT: `${PUBLIC_BASE_ROUTE}/history_snapshot/enable`,
    DISABLE_HISTORY_SNAPSHOT: `${PUBLIC_BASE_ROUTE}/history_snapshot/disable`,
    CRUD_CREATE: `${PUBLIC_BASE_ROUTE}/entities/{entityType}`,
    CRUD_UPDATE: `${PUBLIC_BASE_ROUTE}/entities/{entityType}`,
    CRUD_BULK_UPDATE: `${PUBLIC_BASE_ROUTE}/entities/bulk`,
    CRUD_GET: `${PUBLIC_BASE_ROUTE}/entities`,
    CRUD_DELETE: `${PUBLIC_BASE_ROUTE}/entities/`,
    RESOLUTION_LINK: `${PUBLIC_BASE_ROUTE}/resolution/link`,
    RESOLUTION_UNLINK: `${PUBLIC_BASE_ROUTE}/resolution/unlink`,
    RESOLUTION_GROUP: `${PUBLIC_BASE_ROUTE}/resolution/group`,
    RESOLUTION_RULES_LIST: `${PUBLIC_BASE_ROUTE}/resolution/rules`,
    RESOLUTION_RULES_ENABLE: `${PUBLIC_BASE_ROUTE}/resolution/rules/{id}/enable`,
    RESOLUTION_RULES_DISABLE: `${PUBLIC_BASE_ROUTE}/resolution/rules/{id}/disable`,
  },
  internal: {
    CHECK_PRIVILEGES: `${INTERNAL_BASE_ROUTE}/check_privileges`,
    // Literal segments win over `{entityType}` in the router, so START and STOP are unambiguous.
    START: `${INTERNAL_BASE_ROUTE}/start`,
    STOP: `${INTERNAL_BASE_ROUTE}/stop`,
    ENGINE_CONFIG: `${INTERNAL_BASE_ROUTE}/{entityType}`,
    FORCE_LOG_EXTRACTION: `${INTERNAL_BASE_ROUTE}/{entityType}/force_log_extraction`,
    FORCE_HISTORY_SNAPSHOT: `${INTERNAL_BASE_ROUTE}/force_history_snapshot`,
    // Install and uninstall of a feature-flagged entity type, kept off the public API until GA.
    FEATURE_FLAGGED_TYPE_INSTALL: `${INTERNAL_BASE_ROUTE}/{entityType}/install`,
    FEATURE_FLAGGED_TYPE_UNINSTALL: `${INTERNAL_BASE_ROUTE}/{entityType}/uninstall`,
    SYSTEM_EVENTS_SETUP: `${INTERNAL_BASE_ROUTE}/system_events/_setup`,
    ENTITY_MAINTAINERS_START: `${INTERNAL_BASE_ROUTE}/entity_maintainers/start/{id}`,
    ENTITY_MAINTAINERS_STOP: `${INTERNAL_BASE_ROUTE}/entity_maintainers/stop/{id}`,
    ENTITY_MAINTAINERS_RUN: `${INTERNAL_BASE_ROUTE}/entity_maintainers/run/{id}`,
    ENTITY_MAINTAINERS_GET: `${INTERNAL_BASE_ROUTE}/entity_maintainers`,
    ENTITY_MAINTAINERS_INIT: `${INTERNAL_BASE_ROUTE}/entity_maintainers/init`,
    RESOLUTION_CUSTOM_RULES: `${INTERNAL_BASE_ROUTE}/resolution/custom_rules`,
    RESOLUTION_CUSTOM_RULE: `${INTERNAL_BASE_ROUTE}/resolution/custom_rules/{id}`,
    RESOLUTION_CUSTOM_RULES_PREVIEW: `${INTERNAL_BASE_ROUTE}/resolution/custom_rules/_preview`,
  },
} as const satisfies Record<string, Record<string, string>>;

export {
  EntityMaintainerTaskStatus,
  EntityMaintainerResponseItem,
  GetEntityMaintainersResponse,
} from './entity_maintainers';

export { RESOLUTION_RULE_IDS, RESOLUTION_RULE_KINDS } from './domain/resolution_rules/constants';
export { SYSTEM_EVENTS_INDEX_PATTERN, getSystemEventsDashboardId } from './domain/system_events';
export type { ResolutionRuleId, ResolutionRuleKind } from './domain/resolution_rules/constants';

export const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return String(error);
};

// Entity types (slim definitions; for EUID translation use common/euid_helpers)
export type EntityType = z.infer<typeof EntityType>;
export const EntityType = lazySchema(() => z.enum(['user', 'host', 'service', 'generic']));

export const ALL_ENTITY_TYPES = Object.values(EntityType.enum);

export {
  ExtractionMode,
  extractionBlockSchema,
  dynamicBlockSchema,
} from './domain/definitions/entity_schema';
export type {
  DynamicBlock,
  EntityDefinitionOfAnyType,
  EntityDefinitionWithoutId,
  ExtractionBlock,
  ExtractedEntityDefinition,
} from './domain/definitions/entity_schema';

// Consumed by the entity inventory plugin, which must not restate the store's definition rules.
export {
  entitySchema,
  ENTITY_DEFINITION_TYPE_PATTERN,
  ENTITY_DEFINITION_TYPE_MAX_LENGTH,
} from './domain/definitions/entity_schema';
export type { EntityDefinitionManagedBy } from './domain/definitions/entity_schema';
export type {
  DynamicAttribute,
  DefinitionCategory,
  DynamicDisplayLabel,
  DynamicMetric,
  DynamicMetricAgg,
  DynamicMetricUnit,
  DynamicSource,
} from './domain/definitions/dynamic';
export {
  DEFINITION_CATEGORIES,
  MAX_FIELD_PATH_LENGTH,
  METRIC_AGGS,
  METRIC_UNITS,
  getIdentityCompositions,
  getIdentityFields,
  getPresenceFilter,
} from './domain/definitions/dynamic';

export type {
  Entity,
  HostEntity,
  UserEntity,
  ServiceEntity,
  GenericEntity,
  EntityField,
  EngineMetadata,
  Asset,
} from './domain/definitions/entity.gen';
export type {
  EntitySummaryHighlight,
  EntitySummaryStaleness,
  EntitySummaryStalenessSignal,
  EntitySummaryStalenessSnapshot,
  EntitySummaryStalenessEntitySnapshot,
  EntitySummaryStalenessReason,
  SaveEntityAiSummaryParams,
  SaveEntityAiSummarySummary,
  PersistedEntityAiSummary,
  GetPersistedAiSummaryResponse,
} from './domain/definitions/entity_summary_staleness';
// Entity AI summary runtime helpers (staleness detection, structural caps, request-length
// caps) intentionally live behind the `@kbn/entity-store/common/entity_summary` subpath, NOT
// this page-load barrel, so they only ship in the chunks that use them (lazy flyout / server)
// rather than on every page load. Only the erased-at-build-time types stay in the barrel.
export type {
  EntitySummaryContent,
  CappedEntitySummaryContent,
} from './domain/definitions/entity_summary_limits';

export interface IdentitySourceFields {
  /** Fields that participate in identity (EUID composition). */
  requiresOneOf: string[];
  /** All field names used in EUID composition, deduplicated. */
  identitySourceFields: string[];
  /** Other document fields the EUID evaluation reads; disjoint from `identitySourceFields`. */
  evaluationSourceFields: string[];
}

export type { NonEcsTimelineDataRow } from './domain/euid/non_ecs_timeline_data';
export type { AssetCriticalityLevel, EntityRiskLevels } from './domain/definitions/entity.gen';
export type { RiskScoreDistribution } from './domain/risk_score_distribution';

export {
  ENTITY_LATEST,
  ENTITY_UPDATES,
  ENTITY_HISTORY,
  ENTITY_METADATA,
  ENTITY_BASE_PREFIX,
  ENTITY_SCHEMA_VERSION_V2,
  MAPPING_VERSION,
  getEntityIndexPattern,
  getLegacySecurityEntityIndexPattern,
  getEntitiesAlias,
  getLatestEntitiesIndexName,
  getLatestEntityIndexPattern,
  getLegacySecurityLatestEntitiesIndexName,
  getLegacySecurityLatestEntityIndexPattern,
  getEntityMetadataAlias,
  getMetadataEntityIndexPattern,
} from './domain/entity_index';

export type {
  EngineStatus,
  EngineDescriptor,
  EngineComponentResource,
  EngineComponentStatus,
  GetEntityStoreStatusResponse,
  InitEntityStoreResponse,
  InspectQuery,
  ListEntitiesResponse,
} from './api_types';

export {
  RELATIONSHIP_KINDS,
  normalizeRelationshipRecord,
} from './domain/entity_metadata/relationship_metadata';
export type {
  RelationshipKind,
  RelationshipMetadataDoc,
  RelationshipMetadataMaintainer,
} from './domain/entity_metadata/relationship_metadata';
export {
  AI_SUMMARY_EVENT_ACTION,
  AI_SUMMARY_RESOLVED_GROUP_VARIANT_ID,
} from './domain/entity_metadata/ai_summary_metadata';
export { buildAiSummaryVariantFilter } from './domain/entity_metadata/ai_summary_query';
export type { AiSummaryVariantMode } from './domain/entity_metadata/ai_summary_query';
export type {
  AiSummaryMetadataDoc,
  AiSummaryHighlightItem,
  AiSummaryMetadataStaleness,
  AiSummaryMetadataStalenessSnapshot,
} from './domain/entity_metadata/ai_summary_metadata';

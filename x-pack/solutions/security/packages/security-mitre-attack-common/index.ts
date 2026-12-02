/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type {
  MitreFramework,
  MitreEntityType,
  MitreTactic,
  MitreTechnique,
  MitreSubtechnique,
  MitreEntity,
} from './src/schema';

export {
  MITRE_FRAMEWORKS,
  mitreFrameworkSchema,
  mitreEntitySchema,
  mitreEntitiesSchema,
} from './src/schema';

export {
  THREAT_FRAMEWORK_NAME,
  THREAT_FRAMEWORK_DISPLAY_NAME,
  getMitreFrameworkByThreatName,
  isMitreFrameworkEnabledInConsumers,
  isAtlasEntityId,
  buildMitreReferenceUrl,
  MITRE_ATTACK_FRAMEWORK,
  MITRE_ATLAS_FRAMEWORK,
  MITRE_ICS_FRAMEWORK,
} from './src/threat_framework';

export type {
  MitreEntityStatus,
  MitreEntityBuckets,
  MitreEntityCollection,
  MitreListParams,
  MitreTacticSummary,
  MitreTechniqueSummary,
  MitreSubtechniqueSummary,
  MitreEntitySummary,
  MitreEntitySummaryBuckets,
  MitreEntitySummaryCollection,
} from './src/types';

export {
  DEFAULT_MITRE_FRAMEWORK,
  DEFAULT_MITRE_ENTITY_STATUS,
  MITRE_FRAMEWORKS_ENABLED_IN_CONSUMERS,
  MITRE_INTERNAL_URL,
  GET_MITRE_ENTITIES_URL,
  MITRE_ATTACK_ENTITY_SO_TYPE,
} from './src/constants';

export { groupThreatsByFramework } from './src/group_threats_by_framework';
export type { ThreatFrameworkGroup } from './src/group_threats_by_framework';

export { buildSoId, getMitreEntityDisplayName } from './src/utils';

export { MitreDataUnavailableError } from './src/mitre_data_unavailable_error';
export type { MitreDataUnavailableReason } from './src/mitre_data_unavailable_error';

export { GetMitreEntitiesRequestQuery } from './src/api';

export type {
  GetMitreEntitiesRequestQueryInput,
  GetMitreEntitiesRequestQueryOutput,
  GetMitreEntitiesRequestParams,
  GetMitreEntitiesResponse,
} from './src/api';

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import type {
  EntityType,
  ManagedEntityDefinition,
} from '../../../common/domain/definitions/entity_schema';
import {
  ALL_ENTITY_TYPES,
  FEATURE_FLAGGED_ENTITY_TYPES,
} from '../../../common/domain/definitions/entity_schema';
import { ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD } from '../../../common/domain/entity_content_hash';
import { ENTITY_BASE_PREFIX, ENTITY_SCHEMA_VERSION_V2 } from '../../../common/domain/entity_index';

type MappingProperties = NonNullable<MappingTypeMapping['properties']>;
const BASE_ENTITY_INDEX_MAPPING = {
  '@timestamp': { type: 'date' },
  'event.ingested': { type: 'date' },
  labels: { type: 'object' },
  tags: { type: 'keyword', ignore_above: 1024 },
  'entity.id': { type: 'keyword' },
  'entity.EngineMetadata.Type': { type: 'keyword' },
  'entity.EngineMetadata.UntypedId': { type: 'keyword' },
  'entity.source': { type: 'keyword' },
  'entity.risk.calculated_level': { type: 'keyword' },
  'entity.risk.calculated_score': { type: 'float' },
  'entity.risk.calculated_score_norm': { type: 'float' },
} as const satisfies MappingProperties;

export const getComponentTemplateName = (type: EntityType, namespace: string) =>
  `${ENTITY_BASE_PREFIX}-${ENTITY_SCHEMA_VERSION_V2}-${type}_${namespace}-latest@platform`;

/**
 * The latest component template of every built-in type, for an index template's `composed_of`.
 * A feature-flagged type's template is created only when that type is installed, so the index
 * template must also list these names in `ignore_missing_component_templates`; until then they
 * add no mappings.
 */
export const getBuiltInComponentTemplateNames = (namespace: string): string[] =>
  [...ALL_ENTITY_TYPES, ...FEATURE_FLAGGED_ENTITY_TYPES].map((type) =>
    getComponentTemplateName(type, namespace)
  );

/** @deprecated Legacy Security-scoped name; used only for upgrade migration. */
export const getLegacySecurityComponentTemplateName = (type: EntityType, namespace: string) =>
  `${ENTITY_BASE_PREFIX}-${ENTITY_SCHEMA_VERSION_V2}-security_${type}_${namespace}-latest@platform`;

export const getEntityDefinitionComponentTemplate = (
  definition: ManagedEntityDefinition,
  namespace: string
) => {
  return {
    name: getComponentTemplateName(definition.type, namespace),
    template: { settings: { hidden: true }, mappings: getIndexMappings(definition) },
  };
};

const getIndexMappings = (definition: ManagedEntityDefinition): MappingTypeMapping => ({
  properties: {
    ...BASE_ENTITY_INDEX_MAPPING,
    [ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD]: { type: 'keyword' },
    ...Object.fromEntries(
      definition.extraction.fields
        .filter(({ mapping }) => mapping)
        .map(({ source, destination, mapping }) => [destination || source, mapping])
    ),
  },
});

export const getUpdatesComponentTemplateName = (type: EntityType, namespace: string) =>
  `${ENTITY_BASE_PREFIX}-${ENTITY_SCHEMA_VERSION_V2}-${type}_${namespace}-updates@platform`;

/** @deprecated Legacy Security-scoped name; used only for upgrade migration. */
export const getLegacySecurityUpdatesComponentTemplateName = (
  type: EntityType,
  namespace: string
) =>
  `${ENTITY_BASE_PREFIX}-${ENTITY_SCHEMA_VERSION_V2}-security_${type}_${namespace}-updates@platform`;

export const getUpdatesEntityDefinitionComponentTemplate = (
  definition: ManagedEntityDefinition,
  namespace: string
) => {
  return {
    name: getUpdatesComponentTemplateName(definition.type, namespace),
    template: { settings: { hidden: true }, mappings: getUpdatesIndexMappings(definition) },
  };
};

const getUpdatesIndexMappings = (definition: ManagedEntityDefinition): MappingTypeMapping => ({
  properties: {
    ...BASE_ENTITY_INDEX_MAPPING,
    ...Object.fromEntries(
      definition.extraction.fields
        .filter(({ mapping }) => mapping)
        .filter(({ source }) => source[0] !== '_')
        .map(({ source, mapping }) => [source, mapping])
    ),
  },
});

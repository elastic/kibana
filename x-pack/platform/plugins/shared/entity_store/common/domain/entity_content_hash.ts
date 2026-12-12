/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFlattenedObject } from '@kbn/std';
import type { EntityType } from './definitions/entity_schema';
import { getEntityDefinition } from './definitions/registry';

/**
 * Holds the content hash of the entity document. Used by the log extraction process to detect
 * changes to the entity document on relevant fields.
 */
export const ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD =
  'entity.EngineMetadata.ExtractionContentHash';

/**
 * Fields the content hash does not cover. The two timestamps change with every extraction and say
 * nothing about content, and the ids identify the document. Both the hash and the guard below use
 * this list, so a write that only carries these fields never invalidates a stored hash.
 */
const FIELDS_EXCLUDED_FROM_CONTENT_HASH = new Set([
  '@timestamp',
  'entity.lifecycle.last_seen',
  'entity.id',
  'entity.hashedId',
]);

export const isExcludedFromContentHash = (field: string): boolean =>
  FIELDS_EXCLUDED_FROM_CONTENT_HASH.has(field);

/**
 * Returns the update `doc` to send: the original `doc` if the write only touches managed fields and fields excluded from the hash,
 * or a new `doc` with the content hash cleared otherwise.
 */
export const withContentHashGuard = <T extends object>(
  entityType: EntityType,
  namespace: string,
  doc: T
): T | (T & { entity: { EngineMetadata: { ExtractionContentHash: null } } }) => {
  const managedFields = new Set(
    getEntityDefinition(entityType, namespace)
      .extraction.fields.filter(({ retention }) => retention.operation === 'managed')
      .map(({ destination }) => destination)
  );
  const writesHashedFields = Object.keys(getFlattenedObject(doc)).some(
    (key) => !isExcludedFromContentHash(key) && !managedFields.has(key)
  );
  if (!writesHashedFields) return doc;

  const entity = ((doc as { entity?: object }).entity ?? {}) as { EngineMetadata?: object };
  return {
    ...doc,
    entity: {
      ...entity,
      EngineMetadata: { ...entity.EngineMetadata, ExtractionContentHash: null },
    },
  };
};

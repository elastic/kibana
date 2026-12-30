/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionWithoutId, EuidAttribute } from '../definitions/entity_schema';
import {
  getPostStatsFieldOverrides,
  getPreAggFieldOverrides,
  isSingleFieldIdentity,
} from '../definitions/entity_schema';
import type { EuidGateOptions } from './commons';
import {
  applyWhenConditionTrueSetFields,
  documentPassesCalculatedIdentityPipelineGate,
  getDocument,
  getEffectiveEuidRanking,
  getFieldsToBeFilteredOn,
  getFieldValue,
  isEuidField,
} from './commons';
import { applyFieldEvaluations } from './field_evaluations';

const ENTITY_NAMESPACE_FIELD = 'entity.namespace';

/**
 * Applies the calculated-identity evaluation pipeline of an entity definition to a document,
 * returning a fresh object — `doc` itself is never mutated. Shared by {@link getEuidFromObject}
 * and {@link getEntityIdentifiersFromDocument}, and by callers (e.g. the creation gate) that need
 * to evaluate a `requires` condition against fields derived at identity-evaluation time
 * (e.g. `entity.namespace`), not just raw document fields.
 *
 * For single-field identities there is nothing to evaluate, so `doc` is returned unchanged.
 */
export function buildEvaluatedDoc(entityDefinition: EntityDefinitionWithoutId, doc: any): any {
  const { identityField } = entityDefinition;

  if (isSingleFieldIdentity(identityField)) {
    return doc;
  }

  let evaluatedDoc = { ...doc };
  if (identityField.fieldEvaluations?.length) {
    const evaluated = applyFieldEvaluations(doc, identityField.fieldEvaluations);
    evaluatedDoc = { ...evaluatedDoc, ...evaluated };
  }
  const preAggFieldOverrides = getPreAggFieldOverrides(entityDefinition);
  if (preAggFieldOverrides?.length) {
    applyWhenConditionTrueSetFields(evaluatedDoc, preAggFieldOverrides);
  }
  const postStatsFieldOverrides = getPostStatsFieldOverrides(entityDefinition);
  if (postStatsFieldOverrides?.length) {
    applyWhenConditionTrueSetFields(evaluatedDoc, postStatsFieldOverrides);
  }
  return evaluatedDoc;
}

/**
 * Constructs an entity id from the provided entity definition and document.
 *
 * It supports both flattened and nested document shapes.
 * If a document contains `_source` property, it will be unwrapped before processing.
 *
 * Example usage:
 * ```ts
 * import { getEuidFromObject } from './memory';
 *
 * const euid = getEuidFromObject(hostDefinition, {
 *   host: { name: 'server1', domain: 'example.com' },
 * });
 * // euid may look like:
 * // 'host:server1.example.com'
 * ```
 *
 * Applies the creation gate: a document that may not put an entity in the store yields `undefined`.
 * For entities that already exist, use {@link getEuidFromObjectForSearch}.
 *
 * @param entityDefinition - The entity definition whose identity rules derive the id
 * @param doc - The document to derive entity id from. May be a flattened or nested shape.
 * @param options - See {@link EuidGateOptions}.
 * @returns An entity id string, or undefined if the document does not contain enough identifying information.
 */
export function getEuidFromObject(
  entityDefinition: EntityDefinitionWithoutId,
  doc: any,
  options?: EuidGateOptions
) {
  if (!doc) {
    return undefined;
  }

  doc = getDocument(doc);
  const { identityField, type: entityType } = entityDefinition;

  if (isSingleFieldIdentity(identityField)) {
    const value = getFieldValue(doc, identityField.singleField);
    if (value === undefined) {
      return undefined;
    }
    if (identityField.skipTypePrepend) {
      return value;
    }
    return `${entityType}:${value}`;
  }

  const evaluatedDoc = buildEvaluatedDoc(entityDefinition, doc);

  if (!documentPassesCalculatedIdentityPipelineGate(evaluatedDoc, entityDefinition, options)) {
    return undefined;
  }

  return composeEuid(entityDefinition, evaluatedDoc);
}

/**
 * Computes the id an entity-store record would get today, from the record's own fields.
 *
 * Unlike {@link getEuidFromObject} this trusts the stored `entity.namespace` instead of re-deriving
 * it: a record keeps neither `event.module` nor `data_stream.dataset`, so re-deriving would collapse
 * it to the fallback namespace (see {@link getEuidDslFilterBasedOnEntityRecord}). It also skips the
 * creation gate, since the entity is already in the store.
 *
 * @param entityDefinition - The entity definition whose identity rules derive the id
 * @param record - The entity-store record. May be a flattened or nested shape, or an ES hit.
 * @returns An entity id string, or undefined if the record does not contain enough identifying information.
 */
export function getEuidFromEntityRecord(
  entityDefinition: EntityDefinitionWithoutId,
  record: any
): string | undefined {
  if (!record) {
    return undefined;
  }

  const doc = getDocument(record);
  if (isSingleFieldIdentity(entityDefinition.identityField)) {
    return getEuidFromObject(entityDefinition, doc);
  }

  const storedNamespace = getFieldValue(doc, ENTITY_NAMESPACE_FIELD);
  const evaluatedDoc = buildEvaluatedDoc(entityDefinition, doc);
  if (storedNamespace !== undefined) {
    evaluatedDoc[ENTITY_NAMESPACE_FIELD] = storedNamespace;
  }
  return composeEuid(entityDefinition, evaluatedDoc);
}

function composeEuid(
  { identityField, type: entityType }: EntityDefinitionWithoutId,
  evaluatedDoc: any
): string | undefined {
  if (isSingleFieldIdentity(identityField)) {
    return undefined;
  }

  const composedId = getComposedFieldValues(
    evaluatedDoc,
    getEffectiveEuidRanking(evaluatedDoc, identityField)
  );
  if (composedId.length === 0) {
    return undefined;
  }

  const rawId = composedId.join('');
  if (identityField.skipTypePrepend) {
    return rawId;
  }
  return `${entityType}:${rawId}`;
}

/**
 * Like {@link getEuidFromObject} without the creation gate, so IdP and shared-account documents
 * still resolve to an entity that already exists.
 *
 * For risk scoring and enrichment. The caller checks store membership; this only answers which
 * entity a document refers to.
 *
 * @param entityDefinition - The entity definition whose identity rules derive the id
 * @param doc - The document to derive entity id from. May be a flattened or nested shape.
 * @returns An entity id string, or undefined if the document does not contain enough identifying information.
 */
export function getEuidFromObjectForSearch(entityDefinition: EntityDefinitionWithoutId, doc: any) {
  return getEuidFromObject(entityDefinition, doc, { applyPostAggFilter: false });
}

/**
 * Extracts identity field name → value pairs from a document (flattened, nested, or ES hit with `_source`)
 * using the same rules as {@link getEuidFromObject}. Use for entity store resolution / flyout identity seeds.
 */
export function getEntityIdentifiersFromDocument(
  entityDefinition: EntityDefinitionWithoutId,
  doc: unknown
): Record<string, string> | undefined {
  if (!doc) {
    return undefined;
  }

  const workingDoc = getDocument(doc);
  const { identityField } = entityDefinition;

  if (isSingleFieldIdentity(identityField)) {
    const value = getFieldValue(workingDoc, identityField.singleField);
    if (value === undefined) {
      return undefined;
    }
    return { [identityField.singleField]: value };
  }

  const evaluatedDoc = buildEvaluatedDoc(entityDefinition, workingDoc);

  if (!documentPassesCalculatedIdentityPipelineGate(evaluatedDoc, entityDefinition)) {
    return undefined;
  }

  const fieldsToBeFilteredOn = getFieldsToBeFilteredOn(
    evaluatedDoc,
    getEffectiveEuidRanking(evaluatedDoc, identityField)
  );
  if (fieldsToBeFilteredOn.rankingPosition === -1) {
    return undefined;
  }
  return fieldsToBeFilteredOn.values;
}

function getComposedFieldValues(doc: any, euidFields: EuidAttribute[][]): string[] {
  for (const composition of euidFields) {
    const composedFieldValues = composition.map((attr) => {
      if (isEuidField(attr)) {
        return getFieldValue(doc, attr.field);
      }
      return attr.sep;
    });

    if (composedFieldValues.every((value): value is string => value !== undefined)) {
      return composedFieldValues;
    }
  }
  return [];
}

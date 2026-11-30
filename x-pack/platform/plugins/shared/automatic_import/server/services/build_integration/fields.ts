/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IFieldsMetadataClient } from '@kbn/fields-metadata-plugin/server/services/fields_metadata/types';
import {
  getFieldTypeCompatibility,
  getFieldValue,
  isUnsafeProperty,
  mergeObjectElements,
  mergeSamples,
  mergeValueTypes,
} from '../../../common';
import type { FieldMappingEntry } from '../saved_objects/saved_objects_service';

const determineType = (value: unknown): string => {
  if (typeof value === 'object' && value !== null) return 'group';
  if (typeof value === 'string') return 'keyword';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return Number.isInteger(value) ? 'long' : 'double';
  return 'keyword';
};

interface RawField {
  name: string;
  type: string;
}

/** A type suggested for a field, by the analysis agent or from a saved mapping. */
export interface SuggestedFieldType {
  name: string;
  type: string;
}

const INTEGER_TYPES: ReadonlySet<string> = new Set([
  'byte',
  'short',
  'integer',
  'long',
  'unsigned_long',
]);

/** True when every value indexes as the type without failing or losing its decimals. */
const valuesFitType = (type: string, documentValues: readonly unknown[]): boolean => {
  if (getFieldTypeCompatibility(type, documentValues).status !== 'compatible') return false;
  if (!INTEGER_TYPES.has(type)) return true;
  return documentValues
    .flat(Infinity)
    .filter((value) => typeof value === 'number' || typeof value === 'string')
    .every((value) => Number.isInteger(Number(value)));
};

const collectFields = (obj: unknown, parentPath: string): RawField[] => {
  if (typeof obj !== 'object' || obj === null) {
    return [{ name: parentPath, type: determineType(obj) }];
  }

  if (Array.isArray(obj)) {
    const mergedElements = mergeObjectElements(obj, { distinct: true });
    if (mergedElements) {
      return collectFields(mergedElements, parentPath);
    }
    const elementTypes = obj
      .flat(Infinity)
      .filter((element) => element != null)
      .map(determineType);
    return [{ name: parentPath, type: mergeValueTypes(elementTypes, 'keyword') }];
  }

  const fields: RawField[] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (!isUnsafeProperty(key)) {
      const fieldPath = parentPath ? `${parentPath}.${key}` : key;
      fields.push(...collectFields(value, fieldPath));
    }
  }
  return fields;
};

/**
 * Generates field mappings from pipeline output documents.
 * Merges all docs into a single representative object, walks the structure,
 * and produces a flat list of fields with their types and ECS status.
 *
 * ECS status is determined by querying the fields_metadata plugin which
 * maintains the canonical list of ECS field definitions.
 */
export const generateFieldMappings = async (
  pipelineDocs: Array<Record<string, unknown>>,
  fieldsMetadataClient: IFieldsMetadataClient,
  suggestedTypes?: readonly SuggestedFieldType[]
): Promise<FieldMappingEntry[]> => {
  if (pipelineDocs.length === 0) return [];

  const merged = mergeSamples(pipelineDocs, { distinct: true });
  const rawFields: RawField[] = [];

  for (const [key, value] of Object.entries(merged)) {
    if (!isUnsafeProperty(key)) {
      rawFields.push(...collectFields(value, key));
    }
  }

  if (rawFields.length === 0) return [];

  const suggestedTypeMap = new Map((suggestedTypes ?? []).map(({ name, type }) => [name, type]));
  // A suggested type wins over the inferred one only when the sample values fit it.
  const getSuggestedType = (name: string): string | undefined => {
    const type = suggestedTypeMap.get(name);
    if (type === undefined) return undefined;
    const documentValues = pipelineDocs.map((document) => getFieldValue(document, name));
    return valuesFitType(type, documentValues) ? type : undefined;
  };

  const allFieldNames = rawFields.map((f) => f.name);
  const ecsFieldsDict = await fieldsMetadataClient.find({
    fieldNames: allFieldNames,
    source: ['ecs'],
  });
  const ecsFieldsMap = ecsFieldsDict.toPlain();

  return rawFields.map((f) => {
    const ecsEntry = ecsFieldsMap[f.name];
    const isEcs = !!ecsEntry;
    const ecsType = isEcs ? ecsEntry.type : undefined;
    return {
      ...f,
      type: ecsType ?? getSuggestedType(f.name) ?? f.type,
      is_ecs: isEcs,
    };
  });
};

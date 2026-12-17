/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FieldTypeChange, FieldTypeError } from '../../../common';
import { getFieldTypeCompatibility, getFieldValue } from '../../../common';
import type { ApprovedFieldType } from '../saved_objects/schemas/types';
import type { FieldMappingEntry } from '../saved_objects/saved_objects_service';

type SampleDocument = Record<string, unknown> | undefined;

/** Returns the fields that an approval ships, leaving out objects. */
export const toApprovedFieldTypes = (fieldMapping: FieldMappingEntry[]): ApprovedFieldType[] =>
  fieldMapping.filter(({ type }) => type !== 'group').map(({ name, type }) => ({ name, type }));

/**
 * Adds the current field types to the approved ones. Fields the pipeline no longer produces are
 * kept, so they are pinned to their approved type if they come back.
 */
export const mergeApprovedFieldTypes = (
  approved: ApprovedFieldType[],
  fieldMapping: FieldMappingEntry[]
): ApprovedFieldType[] => {
  const typeByName = new Map(approved.map(({ name, type }) => [name, type]));
  for (const { name, type } of toApprovedFieldTypes(fieldMapping)) {
    typeByName.set(name, type);
  }
  return [...typeByName].map(([name, type]) => ({ name, type }));
};

/** Reports explicit changes that would give an approved field a different type. */
export const collectApprovedChangeErrors = (
  changes: FieldTypeChange[],
  approvedTypes: ReadonlyMap<string, string>
): FieldTypeError[] =>
  changes.flatMap(({ name, type }) => {
    const approvedType = approvedTypes.get(name);
    if (approvedType === undefined || approvedType === type) return [];
    return [{ name, issue: 'approved_field_locked', approved_type: approvedType }];
  });

const getAncestors = (name: string): string[] => {
  const segments = name.split('.');
  return segments.slice(1).map((_segment, index) => segments.slice(0, index + 1).join('.'));
};

/** Returns the approved fields that became objects, or whose parent object became a value. */
const findStructureConflicts = (
  fieldMapping: FieldMappingEntry[],
  approvedTypes: ReadonlyMap<string, string>
): string[] => {
  const names = new Set(fieldMapping.map(({ name }) => name));
  const parents = new Set(fieldMapping.flatMap(({ name }) => getAncestors(name)));
  return [...approvedTypes.keys()].filter(
    (name) =>
      !names.has(name) &&
      (parents.has(name) || getAncestors(name).some((ancestor) => names.has(ancestor)))
  );
};

/**
 * Returns the approved fields that the saved mapping has and the new mapping doesn't, leaving out
 * fields that became objects (those are reported as type changes).
 */
export const findRemovedApprovedFields = (
  savedFieldMapping: FieldMappingEntry[],
  fieldMapping: FieldMappingEntry[],
  approvedTypes: ReadonlyMap<string, string>
): string[] => {
  const names = new Set(fieldMapping.map(({ name }) => name));
  const conflicts = new Set(findStructureConflicts(fieldMapping, approvedTypes));
  return savedFieldMapping
    .map(({ name }) => name)
    .filter((name) => approvedTypes.has(name) && !names.has(name) && !conflicts.has(name));
};

/**
 * Keeps approved fields at their approved type. A field that became an object, or whose values
 * can't be stored as the approved type, is reported. Samples that the saved pipeline's output
 * already couldn't store aren't counted against an edit, so they don't block unrelated edits.
 * `savedDocuments` holds that output for the same samples, in the same order as `documents`.
 */
export const pinApprovedFieldTypes = (
  fieldMapping: FieldMappingEntry[],
  approvedTypes: ReadonlyMap<string, string>,
  documents: SampleDocument[],
  savedDocuments: SampleDocument[] = []
): { fieldMapping: FieldMappingEntry[]; errors: FieldTypeError[] } => {
  const errors: FieldTypeError[] = findStructureConflicts(fieldMapping, approvedTypes).map(
    (name) => ({ name, issue: 'approved_field_locked', approved_type: approvedTypes.get(name) })
  );
  const getValues = (name: string, docs: SampleDocument[]) =>
    docs.map((document) => (document ? getFieldValue(document, name) : undefined));
  const fails = (type: string, values: unknown[]) =>
    getFieldTypeCompatibility(type, values).status === 'certain_failure';
  const checkValues = (name: string, type: string, approvedType: string) => {
    const values = getValues(name, documents);
    const { status, issue, failingDocuments, totalDocuments } = getFieldTypeCompatibility(
      type,
      values
    );
    if (status !== 'certain_failure') return;
    const savedValues = getValues(name, savedDocuments);
    // Differing constant values are a problem across samples, not in any one of them.
    const isNewFailure =
      issue === 'multiple_constant_values'
        ? !fails(type, savedValues)
        : values.some((value, index) => fails(type, [value]) && !fails(type, [savedValues[index]]));
    if (isNewFailure) {
      errors.push({
        name,
        issue,
        failing_documents: failingDocuments,
        total_documents: totalDocuments,
        approved_type: approvedType,
      });
    }
  };
  const pinned = fieldMapping.map((mapping) => {
    const { name, type, is_ecs: isEcs } = mapping;
    const approvedType = approvedTypes.get(name);
    if (approvedType === undefined) return mapping;

    // ECS fields keep their ECS type, which the mapping alone doesn't check against the values.
    if (isEcs) {
      checkValues(name, type, approvedType);
      return mapping;
    }
    if (type === approvedType) return mapping;

    if (type === 'group') {
      errors.push({ name, issue: 'approved_field_locked', approved_type: approvedType });
      return mapping;
    }

    checkValues(name, approvedType, approvedType);
    return { ...mapping, type: approvedType };
  });
  return { fieldMapping: pinned, errors };
};

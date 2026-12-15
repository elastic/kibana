/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DataStreamEditsFailure,
  DataStreamEditsResult,
  FieldMapping,
  FieldTypeChange,
  FieldTypeError,
  FieldTypeOverride,
  PipelineDefinition,
} from '../../../../../common';
import { stripFieldTypeProcessors } from '../../../../../common';
import * as i18n from './translations';
import { unwrapPipelineDocument } from './utils';

/** Staged field types by field name. */
export type PendingTypes = Record<string, string>;

export const stringifyPipeline = (pipeline: object): string => JSON.stringify(pipeline, null, 2);

const isPipelineDefinition = (value: unknown): value is PipelineDefinition =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  (!('processors' in value) || Array.isArray(value.processors));

/** Throws with a readable message when the text is not a pipeline object. */
export const parsePipeline = (text: string): PipelineDefinition => {
  const parsed: unknown = JSON.parse(text);
  if (!isPipelineDefinition(parsed)) {
    throw new Error(i18n.EDIT_PIPELINE_FLYOUT.pipelineNotObjectError);
  }
  return parsed;
};

/** The pipeline text without generated field type processors, so only hand edits differ. */
export const toHandEditedText = (text: string): string => {
  try {
    return stringifyPipeline(stripFieldTypeProcessors(parsePipeline(text)));
  } catch {
    return text;
  }
};

export const unwrapDocuments = (
  documents: Array<Record<string, unknown>>
): Array<Record<string, unknown>> =>
  documents
    .map((document) => unwrapPipelineDocument(document))
    .filter((document): document is Record<string, unknown> => document !== undefined);

export const toChanges = (pendingTypes: PendingTypes): FieldTypeChange[] =>
  Object.entries(pendingTypes).map(([name, type]) => ({ name, type }));

export const byName = (errors: FieldTypeError[]): Record<string, FieldTypeError> =>
  Object.fromEntries(errors.map((error) => [error.name, error]));

// Field errors that need a fix in the pipeline text rather than another type in the Table.
const PIPELINE_ONLY_ISSUES: ReadonlySet<string> = new Set([
  'approved_field_locked',
  'duplicate_generated_processor',
  'invalid_convert_type',
  'mixed_array_shape',
  'unsupported_generated_processor',
]);

// Field types that group other fields, so the Table has no type picker for them.
const NON_LEAF_TYPES: ReadonlySet<string> = new Set(['group', 'object', 'nested']);

/**
 * Whether the Table can fix a failed preview: only field type errors, each on a field the Table
 * lists with a type picker.
 */
export const isFixableInTable = (
  {
    field_errors: fieldErrors,
    pipeline_errors: pipelineErrors,
    removed_approved_fields: removedApprovedFields,
  }: DataStreamEditsFailure,
  fieldMappings: readonly FieldMapping[] = [],
  isDataStreamApproved = false
): boolean => {
  // Approved types can't change, so only the pipeline can fix these errors.
  if (isDataStreamApproved) return false;
  const editableFields = new Set(
    fieldMappings
      .filter(({ is_ecs: isEcs, type }) => !isEcs && !NON_LEAF_TYPES.has(type))
      .map(({ name }) => name)
  );
  return (
    !pipelineErrors &&
    !removedApprovedFields?.length &&
    fieldErrors.length > 0 &&
    fieldErrors.every(
      ({ name, issue, approved_type: approvedType }) =>
        issue !== undefined &&
        !PIPELINE_ONLY_ISSUES.has(issue) &&
        approvedType === undefined &&
        editableFields.has(name)
    )
  );
};

/** Staged types relative to the saved data stream that reproduce the preview. */
export const getPendingFromPreview = (
  preview: DataStreamEditsResult,
  savedOverrides: FieldTypeOverride[]
): PendingTypes => {
  // Type changes can't be saved after approval, so a preview never stages any.
  if (preview.data_stream_approved) return {};
  const savedTypes = new Map(savedOverrides.map(({ name, type }) => [name, type]));
  const previewNames = new Set(preview.field_type_overrides.map(({ name }) => name));
  const pending: PendingTypes = {};

  for (const { name, type } of preview.field_type_overrides) {
    if (savedTypes.get(name) !== type) pending[name] = type;
  }
  const removedNames = savedOverrides
    .map(({ name }) => name)
    .filter((name) => !previewNames.has(name) && !preview.dropped_field_types.includes(name));
  for (const name of removedNames) {
    const type = preview.field_mapping.find((mapping) => mapping.name === name)?.type;
    // The pipeline may now produce the saved type by itself, which needs no change.
    if (type && type !== savedTypes.get(name)) pending[name] = type;
  }
  return pending;
};

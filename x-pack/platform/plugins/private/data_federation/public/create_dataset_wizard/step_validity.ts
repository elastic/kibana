/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TIMESTAMP_FIELD_ID, TIMESTAMP_LOGICAL_FIELD_NAME } from './constants';
import {
  errorModeAllowsBudget,
  validateMaxErrorRatio,
  validateMaxErrors,
  isFieldDefinitionVisible,
  type CreateDatasetFormValues,
} from './create_dataset_form_state';
import type { MappingEditorValue } from './mapping_step/mapping_editor';
import type { DatasetWizardStepId, FieldDefinition } from './types';
import { FIELD_VALIDATION_RULES } from './options_step/csv_tsv/field_validation_rules';

type MappingField = MappingEditorValue['fields'][number];

export const isTimestampField = (field: MappingField): boolean =>
  field.id === TIMESTAMP_FIELD_ID || field.name.trim() === TIMESTAMP_LOGICAL_FIELD_NAME;

/** A timestamp field, when present, needs a source path. */
export const isTimestampFieldValid = ({ fields }: MappingEditorValue): boolean => {
  const timestampField = fields.find(isTimestampField);
  return !timestampField || timestampField.path.trim() !== '';
};

/** Without schema inference, at least one named and typed field must be mapped. */
export const isDefineSchemaValid = ({ dynamic, fields }: MappingEditorValue): boolean =>
  dynamic || fields.some((field) => !isTimestampField(field) && field.name.trim() && field.type);

/** Runs the validation rules of the shown field definitions of the chosen format against values. */
const getFieldDefinitionResults = (
  values: CreateDatasetFormValues,
  fieldDefinitions: readonly FieldDefinition[]
): Array<true | string> => {
  const { fieldValues } = values.settings;
  return fieldDefinitions.flatMap((definition) => {
    const { id, validator } = definition;
    if (!isFieldDefinitionVisible(definition, fieldValues)) return [];
    const validate = validator ? FIELD_VALIDATION_RULES[validator].validate : undefined;
    return Object.values(validate ?? {}).map((rule) => rule(fieldValues[id] ?? '', values));
  });
};

/**
 * Runs the Additional settings field rules against values, limited to the fields that step shows for them.
 * Keep in sync with the `rules` of the fields rendered by `CreateDatasetAdditionalSettings`.
 */
const isSettingsStepValid = (
  values: CreateDatasetFormValues,
  fieldDefinitions: readonly FieldDefinition[]
): boolean => {
  const { settings } = values;
  const results = [
    ...(errorModeAllowsBudget(settings.error_mode)
      ? [validateMaxErrors(settings.max_errors), validateMaxErrorRatio(settings.max_error_ratio)]
      : []),
    ...getFieldDefinitionResults(values, fieldDefinitions),
  ];
  return results.every((result) => result === true);
};

const isMappingStepValid = ({ mappings }: CreateDatasetFormValues): boolean =>
  isTimestampFieldValid(mappings) && isDefineSchemaValid(mappings);

/**
 * `fieldDefinitions` are those of the format the values choose.
 * The skippable steps (those between the first and last) whose rules pass for `values`, so a saved
 * dataset can be navigated freely without visiting each step first.
 */
export const getValidStepIds = (
  values: CreateDatasetFormValues,
  fieldDefinitions: readonly FieldDefinition[]
): DatasetWizardStepId[] => [
  ...(isSettingsStepValid(values, fieldDefinitions) ? (['settings'] as const) : []),
  ...(isMappingStepValid(values) ? (['mapping'] as const) : []),
];

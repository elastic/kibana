/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidDelimiter } from '../../../../common';
import {
  getFieldValueFormName,
  hasNumberConstraints,
  validateDelimiter,
  validateDistinctCsvCharacter,
  validateEscapeCharacter,
  validateNumberConstraints,
  validateRequiredField,
  validateQuoteCharacter,
  type CreateDatasetFormValues,
} from '../create_dataset_form_state';
import type { FieldDefinition } from '../types';

/** Checks a field's form value, returning `true` when it is valid or else the error message. */
export type FieldValueValidator = (value: string, values: CreateDatasetFormValues) => true | string;

/** Named validators a field registers with the form; react-hook-form shows the first that fails. */
type FieldValidators = Readonly<Record<string, FieldValueValidator>>;

/** Rules a field registers with the form, with `deps` naming form fields rather than field ids. */
export interface FieldFormRules {
  readonly validate?: FieldValidators;
  readonly deps?: Array<`settings.fieldValues.${string}`>;
}

/** Validators for settings configured by field definitions that need more than their `validation`, keyed by field id. */
export const FIELD_VALIDATION_RULES: Readonly<Record<string, FieldValidators>> = {
  quote: {
    format: validateQuoteCharacter,
    distinct: validateDistinctCsvCharacter('quote'),
  },
  escape: {
    format: validateEscapeCharacter,
    distinct: validateDistinctCsvCharacter('escape'),
  },
  delimiter: {
    format: validateDelimiter,
    distinct: validateDistinctCsvCharacter('delimiter'),
  },
};

const getFieldValidators = (id: string): FieldValidators | undefined =>
  Object.hasOwn(FIELD_VALIDATION_RULES, id) ? FIELD_VALIDATION_RULES[id] : undefined;

/**
 * The form rules of a field definition: the validators keyed by its id, a check that a
 * field whose `validation` is `required` has a value while shown and its `required` condition holds,
 * and a range check for a number field whose `validation` has a `min`, `max` or a step of 1. Its
 * `validation.field_dependencies` are the form fields revalidated when it changes. `undefined` when
 * the field has none of them.
 */
export const getFieldFormRules = (definition: FieldDefinition): FieldFormRules | undefined => {
  const { id, valueType, validation = {} } = definition;
  const validate: Record<string, FieldValueValidator> = {
    ...getFieldValidators(id),
    ...(validation.required ? { required: validateRequiredField(definition) } : {}),
    ...(valueType === 'number' && hasNumberConstraints(validation)
      ? { range: validateNumberConstraints(validation) }
      : {}),
  };
  const deps = validation.field_dependencies?.map(getFieldValueFormName);
  const hasValidators = Object.keys(validate).length > 0;
  if (!hasValidators && !deps) return undefined;
  return { validate: hasValidators ? validate : undefined, deps };
};

/** Checks a value typed into a combo box before it is accepted as a custom option, keyed by field id. */
const CUSTOM_VALUE_VALIDATORS: Readonly<Record<string, (value: string) => boolean>> = {
  delimiter: isValidDelimiter,
};

/** The custom value check of the field with the given id; fields without one accept any non-blank value. */
export const getCustomValueValidator = (id: string): ((value: string) => boolean) | undefined =>
  Object.hasOwn(CUSTOM_VALUE_VALIDATORS, id) ? CUSTOM_VALUE_VALIDATORS[id] : undefined;

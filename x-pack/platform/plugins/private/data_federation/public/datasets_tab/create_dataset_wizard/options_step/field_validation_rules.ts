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

/** Rules for any field configured by a definition, so a rule set can be applied by name to whichever field references it. */
interface FieldValidationRules {
  readonly validate?: Readonly<Record<string, FieldValueValidator>>;
  /** Ids of the fields revalidated when the field changes. */
  readonly deps?: readonly string[];
}

/** Rules a field registers with the form, with `deps` naming form fields rather than field ids. */
export interface FieldFormRules {
  readonly validate?: Readonly<Record<string, FieldValueValidator>>;
  readonly deps?: Array<`settings.fieldValues.${string}`>;
}

/** Predefined form validation rules for settings configured by field definitions, referenced by a field definition's `validator`. */
export const FIELD_VALIDATION_RULES: {
  readonly quote: FieldValidationRules;
  readonly escape: FieldValidationRules;
  readonly mode: FieldValidationRules;
  readonly delimiter: FieldValidationRules;
} = {
  quote: {
    validate: {
      format: validateQuoteCharacter,
      distinct: validateDistinctCsvCharacter('quote'),
    },
    deps: ['delimiter', 'escape'],
  },
  escape: {
    validate: {
      format: validateEscapeCharacter,
      distinct: validateDistinctCsvCharacter('escape'),
    },
    deps: ['delimiter', 'quote'],
  },
  mode: {
    deps: ['delimiter', 'quote', 'escape'],
  },
  delimiter: {
    validate: {
      format: validateDelimiter,
      distinct: validateDistinctCsvCharacter('delimiter'),
    },
    deps: ['quote', 'escape'],
  },
};

/**
 * The form rules of a field definition: those of its `validator`, plus a check that a `required`
 * field has a value while shown and a range check for a number field with a `min`, `max` or a step
 * of 1. `undefined` when the field has none of them.
 */
export const getFieldFormRules = (definition: FieldDefinition): FieldFormRules | undefined => {
  const { valueType, validator, required } = definition;
  const rules = validator ? FIELD_VALIDATION_RULES[validator] : undefined;
  const requiredRule = required ? { required: validateRequiredField(definition) } : undefined;
  const range =
    valueType === 'number' && hasNumberConstraints(definition)
      ? { range: validateNumberConstraints(definition) }
      : undefined;
  if (!rules && !requiredRule && !range) return undefined;
  const validate = { ...rules?.validate, ...requiredRule, ...range };
  return {
    validate: Object.keys(validate).length > 0 ? validate : undefined,
    deps: rules?.deps?.map(getFieldValueFormName),
  };
};

/**
 * Checks a value typed into a combo box before it is accepted as a custom option, keyed by the
 * field definition's `validator`; fields without one accept any non-blank value.
 */
export const CUSTOM_VALUE_VALIDATORS: Partial<
  Record<keyof typeof FIELD_VALIDATION_RULES, (value: string) => boolean>
> = {
  delimiter: isValidDelimiter,
};

/** Name of a predefined validation rule set, referenced by a field definition's `validator`. */
export type FieldValidatorKey = keyof typeof FIELD_VALIDATION_RULES;

export const isFieldValidatorKey = (value: string): value is FieldValidatorKey =>
  Object.hasOwn(FIELD_VALIDATION_RULES, value);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidDelimiter } from '../../../../common';
import {
  getFieldValueFormName,
  validateDelimiter,
  validateDistinctCsvCharacter,
  validateEscapeCharacter,
  validateMaxErrorRatio,
  validateMaxErrors,
  validatePartitionPath,
  validateQuoteCharacter,
  validateSkipRows,
  type CreateDatasetFormValues,
} from '../create_dataset_form_state';

/** Checks a field's form value, returning `true` when it is valid or else the error message. */
export type FieldValueValidator = (value: string, values: CreateDatasetFormValues) => true | string;

/** Rules for any field configured by a definition, so a rule set can be applied by name to whichever field references it. */
interface FieldValidationRules {
  readonly validate?: Readonly<Record<string, FieldValueValidator>>;
  /** Form fields revalidated when the field changes. */
  readonly deps?: Array<`settings.fieldValues.${string}`>;
}

/** Predefined form validation rules for settings configured by field definitions, referenced by a field definition's `validator`. */
export const FIELD_VALIDATION_RULES: {
  readonly quote: FieldValidationRules;
  readonly escape: FieldValidationRules;
  readonly skipRows: FieldValidationRules;
  readonly mode: FieldValidationRules;
  readonly delimiter: FieldValidationRules;
  readonly partitionPath: FieldValidationRules;
  readonly maxErrors: FieldValidationRules;
  readonly maxErrorRatio: FieldValidationRules;
} = {
  quote: {
    validate: {
      format: validateQuoteCharacter,
      distinct: validateDistinctCsvCharacter('quote'),
    },
    deps: [getFieldValueFormName('delimiter'), getFieldValueFormName('escape')],
  },
  escape: {
    validate: {
      format: validateEscapeCharacter,
      distinct: validateDistinctCsvCharacter('escape'),
    },
    deps: [getFieldValueFormName('delimiter'), getFieldValueFormName('quote')],
  },
  skipRows: {
    validate: { range: validateSkipRows },
  },
  mode: {
    deps: [
      getFieldValueFormName('delimiter'),
      getFieldValueFormName('quote'),
      getFieldValueFormName('escape'),
    ],
  },
  delimiter: {
    validate: {
      format: validateDelimiter,
      distinct: validateDistinctCsvCharacter('delimiter'),
    },
    deps: [getFieldValueFormName('quote'), getFieldValueFormName('escape')],
  },
  partitionPath: {
    validate: { required: validatePartitionPath },
  },
  maxErrors: {
    validate: { range: validateMaxErrors },
  },
  maxErrorRatio: {
    validate: { range: validateMaxErrorRatio },
  },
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseControllerProps } from 'react-hook-form';

import {
  validateDistinctCsvCharacter,
  validateEscapeCharacter,
  validateQuoteCharacter,
  validateSkipRows,
  type CreateDatasetFormValues,
  type StringSettingsFormKey,
} from '../../create_dataset_form_state';

/** Rules for any free-text settings field, so a rule set can be applied by name to whichever field references it. */
type StringFieldValidationRules = UseControllerProps<
  CreateDatasetFormValues,
  `settings.${StringSettingsFormKey}`
>['rules'];

/** Predefined form validation rules for CSV/TSV settings, referenced by a field definition's `validator`. */
export const FIELD_VALIDATION_RULES: {
  readonly quote: StringFieldValidationRules;
  readonly escape: StringFieldValidationRules;
  readonly skipRows: StringFieldValidationRules;
  readonly mode: StringFieldValidationRules;
} = {
  quote: {
    validate: {
      format: validateQuoteCharacter,
      distinct: validateDistinctCsvCharacter('quote'),
    },
    deps: ['settings.delimiter', 'settings.escape'],
  },
  escape: {
    validate: {
      format: validateEscapeCharacter,
      distinct: validateDistinctCsvCharacter('escape'),
    },
    deps: ['settings.delimiter', 'settings.quote'],
  },
  skipRows: {
    validate: { range: validateSkipRows },
  },
  mode: {
    deps: ['settings.delimiter', 'settings.quote', 'settings.escape'],
  },
};

/** Name of a predefined validation rule set, referenced by a field definition's `validator`. */
export type FieldValidatorKey = keyof typeof FIELD_VALIDATION_RULES;

export const isFieldValidatorKey = (value: string): value is FieldValidatorKey =>
  Object.hasOwn(FIELD_VALIDATION_RULES, value);

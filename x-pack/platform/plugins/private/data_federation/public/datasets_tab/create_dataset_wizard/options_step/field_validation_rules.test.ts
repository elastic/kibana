/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import type { CreateDatasetFormValues } from '../create_dataset_form_state';
import {
  FIELD_VALIDATION_RULES,
  getCustomValueValidator,
  getFieldFormRules,
} from './field_validation_rules';

const formValues = { settings: { fieldValues: {} } } as unknown as CreateDatasetFormValues;

describe('getFieldFormRules', () => {
  it('returns undefined for a field without validators or validation', () => {
    expect(getFieldFormRules({ id: 'field', valueType: 'string' })).toBeUndefined();
    expect(getFieldFormRules({ id: 'field', valueType: 'number' })).toBeUndefined();
    expect(getFieldFormRules({ id: 'constructor', valueType: 'string' })).toBeUndefined();
  });

  it('applies the validators keyed by its id and resolves its field dependencies to form fields', () => {
    expect(
      getFieldFormRules({
        id: 'quote',
        valueType: 'string',
        validation: { field_dependencies: ['delimiter', 'escape'] },
      })
    ).toEqual({
      validate: FIELD_VALIDATION_RULES.quote,
      deps: ['settings.fieldValues.delimiter', 'settings.fieldValues.escape'],
    });
  });

  it('leaves validate unset for a field with only field dependencies', () => {
    expect(
      getFieldFormRules({
        id: 'field',
        valueType: 'string',
        validation: { field_dependencies: ['delimiter', 'quote', 'escape'] },
      })
    ).toEqual({
      validate: undefined,
      deps: [
        'settings.fieldValues.delimiter',
        'settings.fieldValues.quote',
        'settings.fieldValues.escape',
      ],
    });
  });

  it('checks a number field with a min or max against its bounds', () => {
    const rules = getFieldFormRules({
      id: 'field',
      valueType: 'number',
      validation: { min: 0, max: 1000, step: 1 },
    });

    expect(rules?.deps).toBeUndefined();
    expect(rules?.validate?.range('500', formValues)).toBe(true);
    expect(rules?.validate?.range('1001', formValues)).toBe(
      createDatasetWizardStrings.settingsNumberBetween(0, 1000, true)
    );
  });

  it('requires a value for a required field', () => {
    const rules = getFieldFormRules({
      id: 'field',
      valueType: 'string',
      validation: { required: true },
    });

    expect(rules?.deps).toBeUndefined();
    expect(rules?.validate?.required('', formValues)).toBe(
      createDatasetWizardStrings.settingsFieldRequired
    );
    expect(rules?.validate?.required('value', formValues)).toBe(true);
  });

  it('does not add a range check to a string field with bounds', () => {
    expect(
      getFieldFormRules({ id: 'field', valueType: 'string', validation: { min: 0 } })
    ).toBeUndefined();
  });
});

describe('getCustomValueValidator', () => {
  it('returns the custom value check keyed by the field id', () => {
    expect(getCustomValueValidator('delimiter')?.('\\t')).toBe(true);
    expect(getCustomValueValidator('delimiter')?.('ab')).toBe(false);
  });

  it('returns undefined for other fields, including names on the object prototype', () => {
    expect(getCustomValueValidator('quote')).toBeUndefined();
    expect(getCustomValueValidator('toString')).toBeUndefined();
  });
});

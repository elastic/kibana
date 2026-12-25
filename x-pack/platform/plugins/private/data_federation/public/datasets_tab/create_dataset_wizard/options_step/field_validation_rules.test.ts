/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import type { CreateDatasetFormValues } from '../create_dataset_form_state';
import { FIELD_VALIDATION_RULES, getFieldFormRules } from './field_validation_rules';

const formValues = { settings: { fieldValues: {} } } as unknown as CreateDatasetFormValues;

describe('getFieldFormRules', () => {
  it('returns undefined for a field without a validator or bounds', () => {
    expect(getFieldFormRules({ id: 'field', valueType: 'string' })).toBeUndefined();
    expect(getFieldFormRules({ id: 'field', valueType: 'number' })).toBeUndefined();
  });

  it('resolves the field ids in deps to the form fields they bind to', () => {
    expect(getFieldFormRules({ id: 'field', valueType: 'string', validator: 'quote' })).toEqual({
      validate: FIELD_VALIDATION_RULES.quote.validate,
      deps: ['settings.fieldValues.delimiter', 'settings.fieldValues.escape'],
    });
  });

  it('leaves validate unset for rules with only deps', () => {
    expect(getFieldFormRules({ id: 'field', valueType: 'string', validator: 'mode' })).toEqual({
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
      min: 0,
      max: 1000,
      step: 1,
    });

    expect(rules?.deps).toBeUndefined();
    expect(rules?.validate?.range('500', formValues)).toBe(true);
    expect(rules?.validate?.range('1001', formValues)).toBe(
      createDatasetWizardStrings.settingsNumberBetween(0, 1000, true)
    );
  });

  it('requires a value for a required field', () => {
    const rules = getFieldFormRules({ id: 'field', valueType: 'string', required: true });

    expect(rules?.deps).toBeUndefined();
    expect(rules?.validate?.required('', formValues)).toBe(
      createDatasetWizardStrings.settingsFieldRequired
    );
    expect(rules?.validate?.required('value', formValues)).toBe(true);
  });

  it('does not add a range check to a string field with bounds', () => {
    expect(getFieldFormRules({ id: 'field', valueType: 'string', min: 0 })).toBeUndefined();
  });
});

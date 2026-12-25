/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DatasetField, getFieldOptionKey } from './dataset_field';

const field = new DatasetField({
  id: 'trim_spaces',
  valueType: 'string',
  label: 'Trim spaces',
  infoText: 'Removes surrounding spaces.',
  placeholder: 'false',
  options: [
    { value: 'true', label: 'Yes', description: 'Trim them.' },
    { id: 'tab', value: '\t' },
  ],
});

describe('DatasetField', () => {
  it('keeps the definition values', () => {
    expect(field.id).toBe('trim_spaces');
    expect(field.valueType).toBe('string');
    expect(field.options).toHaveLength(2);
  });

  it('derives test subjects from the field id and option key', () => {
    expect(field.getTestSubj()).toBe('createDatasetSettingsTrimSpaces');
    expect(field.getOptionTestSubj({ id: 'tab', value: '\t' })).toBe(
      'createDatasetSettingsTrimSpacesOption-tab'
    );
  });

  it('derives the form bindings from the field id', () => {
    expect(field.getFormName()).toBe('settings.fieldValues.trim_spaces');
    expect(field.getListFormName()).toBe('settings.fieldListValues.trim_spaces');
    expect(field.getFormBinding()).toEqual({
      name: 'settings.fieldValues.trim_spaces',
      flag: 'comboBoxValidity.trim_spaces',
    });
  });

  it('derives message ids from the field id', () => {
    expect(field.getMessageId('label')).toBe(
      'xpack.dataFederation.createDatasetForm.fields.trim_spaces.label'
    );
  });

  it('returns its text, falling back to the default messages', () => {
    expect(field.getLabel()).toBe('Trim spaces');
    expect(field.getInfoText()).toBe('Removes surrounding spaces.');
    expect(field.getPlaceholder()).toBe('false');
    expect(new DatasetField({ ...field, placeholder: undefined }).getPlaceholder()).toBe('');
  });

  it('labels options and values, showing a value without a labeled option as is', () => {
    expect(field.getOptionLabel({ value: 'true', label: 'Yes' })).toBe('Yes');
    expect(field.getOptionLabel({ id: 'tab', value: '\t' })).toBe('\t');
    expect(field.getOptionDescription({ value: 'true', description: 'Trim them.' })).toBe(
      'Trim them.'
    );
    expect(field.getOptionDescription({ id: 'tab', value: '\t' })).toBeUndefined();
    expect(field.getValueLabel('true')).toBe('Yes');
    expect(field.getValueLabel('other')).toBe('other');
  });

  it('lists its options with their text and test subjects', () => {
    expect(field.getDisplayOptions()).toEqual([
      {
        value: 'true',
        label: 'Yes',
        description: 'Trim them.',
        'data-test-subj': 'createDatasetSettingsTrimSpacesOption-true',
      },
      {
        value: '\t',
        label: '\t',
        description: undefined,
        'data-test-subj': 'createDatasetSettingsTrimSpacesOption-tab',
      },
    ]);
    expect(new DatasetField({ ...field, options: undefined }).getDisplayOptions()).toEqual([]);
  });

  it('is displayed unless its definition says otherwise', () => {
    expect(field.displayed).toBe(true);
    expect(new DatasetField({ ...field, displayed: false }).displayed).toBe(false);
  });

  it('falls back to its id and no info text without them', () => {
    const unlabeled = new DatasetField({ id: 'region', valueType: 'string' });

    expect(unlabeled.getLabel()).toBe('region');
    expect(unlabeled.getInfoText()).toBeUndefined();
  });

  it('keys an option by its id, or else its value', () => {
    expect(getFieldOptionKey({ id: 'tab', value: '\t' })).toBe('tab');
    expect(getFieldOptionKey({ value: 'true' })).toBe('true');
  });
});

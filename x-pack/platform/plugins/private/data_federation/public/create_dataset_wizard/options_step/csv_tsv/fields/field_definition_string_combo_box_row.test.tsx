/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { I18nProvider } from '@kbn/i18n-react';

import type { CreateDatasetFormValues } from '../../../create_dataset_form_state';
import { emptyDatasetFormValues } from '../../../dataset_form_initial_values';
import { DELIMITER_FIELD_ID, ENCODING_FIELD_ID } from '../field_ids';
import type { DatasetField } from '../../dataset_field';
import { FieldDefinitionStringComboBoxRow } from './field_definition_string_combo_box_row';
import { DatasetFieldsService } from '../../dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();
const allFieldDefinitions = datasetFieldsService.getAllFieldDefinitions();

const encodingDefinition = datasetFieldsService.getFileTypeFieldDefinition(
  'csv',
  ENCODING_FIELD_ID
);
const delimiterDefinition = datasetFieldsService.getFileTypeFieldDefinition(
  'csv',
  DELIMITER_FIELD_ID
);

const renderComponent = (definition: DatasetField) => {
  const Wrapper = () => {
    const methods = useForm<CreateDatasetFormValues>({
      defaultValues: emptyDatasetFormValues(allFieldDefinitions),
    });
    const value = useWatch({ control: methods.control, name: definition.getFormName() });

    return (
      <FormProvider {...methods}>
        <FieldDefinitionStringComboBoxRow definition={definition} />
        <div data-test-subj="fieldValue">{value}</div>
      </FormProvider>
    );
  };

  return render(
    <EuiProvider>
      <I18nProvider>
        <Wrapper />
      </I18nProvider>
    </EuiProvider>
  );
};

const getInput = (comboBox: HTMLElement): HTMLInputElement => {
  const input = comboBox.querySelector('input');
  if (!input) throw new Error('combo box has no input');
  return input;
};

const enterValue = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
  });
};

describe('FieldDefinitionStringComboBoxRow', () => {
  describe('WHEN a preset value is entered with surrounding whitespace', () => {
    it('SHOULD store the trimmed value', async () => {
      const { getByTestId } = renderComponent(encodingDefinition);

      await enterValue(getInput(getByTestId('createDatasetSettingsEncoding')), ' UTF-16 ');

      expect(getByTestId('fieldValue')).toHaveTextContent('UTF-16');
    });
  });

  describe('WHEN a value that is not a preset is entered', () => {
    it('SHOULD store it as a custom value', async () => {
      const { getByTestId } = renderComponent(encodingDefinition);

      await enterValue(getInput(getByTestId('createDatasetSettingsEncoding')), 'Shift_JIS');

      expect(getByTestId('fieldValue')).toHaveTextContent('Shift_JIS');
    });
  });

  it('SHOULD describe the definition default in the help text', () => {
    const { container } = renderComponent(encodingDefinition);
    expect(container).toHaveTextContent('UTF-8 by default');
  });

  describe('WHEN an option with an id is selected', () => {
    it('SHOULD name its test subject by the id and store its value', async () => {
      const { getByTestId, getAllByTestId } = renderComponent(delimiterDefinition);
      const comboBox = getByTestId('createDatasetSettingsDelimiter');

      await act(async () => {
        fireEvent.click(getInput(comboBox));
      });
      const candidates = await waitFor(() =>
        getAllByTestId('createDatasetSettingsDelimiterOption-semicolon')
      );
      const option = candidates.find((el) => el.getAttribute('role') === 'option') ?? candidates[0];
      await act(async () => {
        fireEvent.click(option);
      });

      expect(getByTestId('fieldValue')).toHaveTextContent(';');
    });
  });

  describe('WHEN the definition has a custom value validator', () => {
    it.each([
      ['accepts', '\\t', '\\t'],
      ['accepts', '|', '|'],
      ['accepts', ' ', ' '],
      ['rejects', '\\a', ''],
      ['rejects', 'ab', ''],
    ])('SHOULD %s the custom value %j', async (_outcome, typed, expected) => {
      const { getByTestId } = renderComponent(delimiterDefinition);

      await enterValue(getInput(getByTestId('createDatasetSettingsDelimiter')), typed);

      expect(getByTestId('fieldValue').textContent).toBe(expected);
    });
  });

  describe('WHEN the default value is an invisible character', () => {
    it('SHOULD show its escape sequence in the help text', () => {
      const { container } = renderComponent(
        datasetFieldsService.getFileTypeFieldDefinition('tsv', DELIMITER_FIELD_ID)
      );
      expect(container).toHaveTextContent('\\t by default');
    });
  });
});

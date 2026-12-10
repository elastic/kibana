/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render } from '@testing-library/react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { I18nProvider } from '@kbn/i18n-react';

import type { CreateDatasetFormValues } from '../../../create_dataset_form_state';
import { emptyDatasetFormValues } from '../../../dataset_form_initial_values';
import { ENCODING_FIELD_ID, getCsvTsvFieldDefinition } from '../csv_tsv_field_definitions';
import { FieldDefinitionStringComboBoxRow } from './field_definition_string_combo_box_row';

const encodingDefinition = getCsvTsvFieldDefinition('csv', ENCODING_FIELD_ID);

const renderComponent = () => {
  const Wrapper = () => {
    const methods = useForm<CreateDatasetFormValues>({
      defaultValues: emptyDatasetFormValues(),
    });
    const encoding = useWatch({ control: methods.control, name: 'settings.encoding' });

    return (
      <FormProvider {...methods}>
        <FieldDefinitionStringComboBoxRow definition={encodingDefinition} />
        <div data-test-subj="encodingValue">{encoding}</div>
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

const enterValue = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
  });
};

describe('FieldDefinitionStringComboBoxRow', () => {
  describe('WHEN a preset value is entered with surrounding whitespace', () => {
    it('SHOULD store the trimmed value', async () => {
      const { getByTestId } = renderComponent();
      const input = getByTestId('createDatasetSettingsEncoding').querySelector('input');
      expect(input).not.toBeNull();

      await enterValue(input as HTMLInputElement, ' UTF-16 ');

      expect(getByTestId('encodingValue')).toHaveTextContent('UTF-16');
    });
  });

  describe('WHEN a value that is not a preset is entered', () => {
    it('SHOULD store it as a custom value', async () => {
      const { getByTestId } = renderComponent();
      const input = getByTestId('createDatasetSettingsEncoding').querySelector('input');

      await enterValue(input as HTMLInputElement, 'Shift_JIS');

      expect(getByTestId('encodingValue')).toHaveTextContent('Shift_JIS');
    });
  });

  it('SHOULD describe the definition default in the help text', () => {
    const { container } = renderComponent();
    expect(container).toHaveTextContent('UTF-8 by default');
  });
});

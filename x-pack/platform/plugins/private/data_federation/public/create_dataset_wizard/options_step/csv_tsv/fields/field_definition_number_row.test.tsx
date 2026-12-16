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
import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import { SKIP_ROWS_FIELD_ID } from '../field_ids';
import { FieldDefinitionNumberRow } from './field_definition_number_row';
import { DatasetFieldsService } from '../../dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();
const allFieldDefinitions = datasetFieldsService.getAllFieldDefinitions();

const skipRowsDefinition = datasetFieldsService.getFileTypeFieldDefinition(
  'csv',
  SKIP_ROWS_FIELD_ID
);

const renderField = () => {
  const Wrapper = () => {
    const methods = useForm<CreateDatasetFormValues>({
      defaultValues: emptyDatasetFormValues(allFieldDefinitions),
    });
    const skipRows = useWatch({ control: methods.control, name: 'settings.fieldValues.skip_rows' });

    return (
      <FormProvider {...methods}>
        <FieldDefinitionNumberRow definition={skipRowsDefinition} />
        <div data-test-subj="skipRowsValue">{skipRows}</div>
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

const changeValue = async (input: HTMLElement, value: string) => {
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
};

describe('FieldDefinitionNumberRow', () => {
  describe('WHEN rendering the skip rows definition', () => {
    it('SHOULD apply the definition bounds and describe its default', () => {
      const { getByTestId, container } = renderField();
      const input = getByTestId('createDatasetSettingsSkipRows');

      expect(input).toHaveAttribute('min', '0');
      expect(input).toHaveAttribute('max', '1000');
      expect(input).toHaveAttribute('step', '1');
      expect(container).toHaveTextContent('0 by default');
    });
  });

  describe('WHEN the value changes', () => {
    it('SHOULD allow empty and enforce a whole number between 0 and 1000', async () => {
      const { getByTestId, queryByText, getByText } = renderField();
      const input = getByTestId('createDatasetSettingsSkipRows');
      const invalidMessage = createDatasetWizardStrings.settingsSkipRowsInvalid;

      expect(queryByText(invalidMessage)).toBeNull();

      await changeValue(input, '-1');
      expect(getByTestId('skipRowsValue')).toHaveTextContent('-1');
      expect(getByText(invalidMessage)).toBeInTheDocument();
      expect(input).toHaveAttribute('aria-invalid', 'true');

      await changeValue(input, '1001');
      expect(getByText(invalidMessage)).toBeInTheDocument();

      await changeValue(input, '10.5');
      expect(getByText(invalidMessage)).toBeInTheDocument();

      await changeValue(input, '0');
      expect(getByTestId('skipRowsValue')).toHaveTextContent('0');
      expect(queryByText(invalidMessage)).toBeNull();
      expect(input).not.toHaveAttribute('aria-invalid', 'true');

      await changeValue(input, '1000');
      expect(getByTestId('skipRowsValue')).toHaveTextContent('1000');
      expect(queryByText(invalidMessage)).toBeNull();

      await changeValue(input, '');
      expect(getByTestId('skipRowsValue')).toHaveTextContent('');
      expect(queryByText(invalidMessage)).toBeNull();
    });
  });
});

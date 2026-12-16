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
import { FieldDefinitions } from './field_definitions';
import { DatasetFieldsService } from '../../dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();
const allFieldDefinitions = datasetFieldsService.getAllFieldDefinitions();

const renderUniversalFields = (partitionDetection = '') => {
  const Wrapper = () => {
    const defaultValues = emptyDatasetFormValues(allFieldDefinitions);
    defaultValues.settings.fieldValues.partition_detection = partitionDetection;
    const methods = useForm<CreateDatasetFormValues>({ defaultValues });
    const fileExclusions = useWatch({
      control: methods.control,
      name: 'settings.fieldListValues.file_exclusions',
    });

    return (
      <FormProvider {...methods}>
        <FieldDefinitions definitions={datasetFieldsService.getUniversalFieldDefinitions()} />
        <div data-test-subj="fileExclusionsValue">{JSON.stringify(fileExclusions)}</div>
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

describe('FieldDefinitions', () => {
  describe('WHEN rendering a string list definition', () => {
    it('SHOULD describe its default values', () => {
      const { container } = renderUniversalFields();

      expect(container).toHaveTextContent(
        '["**/_*", "**/.*", "**/_temporary/**", "**/_delta_log/**"] by default'
      );
    });

    it('SHOULD add a trimmed custom value to the list form value', async () => {
      const { getByTestId } = renderUniversalFields();
      const input = getByTestId('createDatasetSettingsFileExclusions').querySelector('input');
      if (!input) throw new Error('file exclusions input not found');

      await act(async () => {
        fireEvent.change(input, { target: { value: ' **/tmp/** ' } });
      });
      await act(async () => {
        fireEvent.keyDown(input, { key: 'Enter' });
      });

      expect(getByTestId('fileExclusionsValue')).toHaveTextContent('["**/tmp/**"]');
    });
  });

  describe('WHEN a definition has a visibility condition', () => {
    it('SHOULD omit the field while the condition fails', () => {
      const { queryByTestId } = renderUniversalFields('hive');

      expect(queryByTestId('createDatasetSettingsPartitionPath')).toBeNull();
    });

    it('SHOULD show the field while the condition holds', () => {
      const { getByTestId } = renderUniversalFields('template');

      expect(getByTestId('createDatasetSettingsPartitionPath')).toBeInTheDocument();
    });
  });
});

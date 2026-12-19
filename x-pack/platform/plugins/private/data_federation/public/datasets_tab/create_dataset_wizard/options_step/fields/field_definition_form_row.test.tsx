/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { createDatasetWizardStrings } from '../../create_dataset_wizard_i18n';
import { COLUMN_PREFIX_FIELD_ID } from '../csv_tsv/field_ids';
import { FieldDefinitionFormRow } from './field_definition_form_row';
import { DatasetFieldsService } from '../dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();

const definition = datasetFieldsService.getFileTypeFieldDefinition('csv', COLUMN_PREFIX_FIELD_ID);

const renderRow = (defaultValue?: string) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <FieldDefinitionFormRow definition={definition} defaultValue={defaultValue}>
          <input data-test-subj="fieldDefinitionFormRowInput" />
        </FieldDefinitionFormRow>
      </I18nProvider>
    </EuiProvider>
  );

describe('FieldDefinitionFormRow', () => {
  describe('WHEN a default value is provided', () => {
    it('SHOULD show the default value help text', () => {
      const { container } = renderRow('col');
      expect(container).toHaveTextContent('col by default');
    });
  });

  describe('WHEN the default value is empty', () => {
    it('SHOULD describe the default as empty', () => {
      const { container } = renderRow('');
      expect(container).toHaveTextContent(
        `${createDatasetWizardStrings.emptyDefaultValueLabel} by default`
      );
    });
  });

  describe('WHEN no default value is provided', () => {
    it('SHOULD omit the help text', () => {
      const { container } = renderRow();
      expect(container).not.toHaveTextContent('by default');
      expect(container.querySelector('.euiFormHelpText')).toBeNull();
    });
  });
});

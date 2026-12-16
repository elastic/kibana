/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Control } from 'react-hook-form';
import { useWatch } from 'react-hook-form';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import type { DataFederationKibanaServices } from '../../types';
import type { CreateDatasetFormValues, DatasetFormatFormValue } from '../create_dataset_form_state';
import { ErrorConfig } from './all_types/fields/error_config';
import { FieldDefinitions } from './csv_tsv/fields/field_definitions';

/** The advanced settings fields of the chosen format, followed by those every format shares and error handling. */
export function AdvancedSettings({ control }: { control: Control<CreateDatasetFormValues> }) {
  const {
    services: { datasetFieldsService },
  } = useKibana<DataFederationKibanaServices>();
  const format: DatasetFormatFormValue = useWatch({ control, name: 'settings.format' });
  const fieldDefinitions = datasetFieldsService
    .getFieldDefinitions(format)
    .filter(({ fieldSet }) => fieldSet === 'advanced');

  return (
    <div data-test-subj="createDatasetAdvancedSettings">
      <FieldDefinitions definitions={fieldDefinitions} />
      <ErrorConfig control={control} />
    </div>
  );
}

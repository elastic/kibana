/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Control } from 'react-hook-form';
import { useWatch } from 'react-hook-form';

import type {
  CreateDatasetFormValues,
  DatasetFormatFormValue,
} from '../../create_dataset_form_state';
import { getCsvTsvFieldDefinitions } from './csv_tsv_field_definitions';
import { FieldDefinitions } from './fields/field_definitions';

export function CsvTsvCommonSettings({ control }: { control: Control<CreateDatasetFormValues> }) {
  const format: DatasetFormatFormValue = useWatch({ control, name: 'settings.format' });
  const fieldDefinitions = getCsvTsvFieldDefinitions(format).filter(
    ({ fieldSet }) => fieldSet === 'common'
  );

  return (
    <div data-test-subj="createDatasetCsvTsvCommonSettings">
      <FieldDefinitions definitions={fieldDefinitions} />
    </div>
  );
}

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
import {
  COLUMN_PREFIX_FIELD_ID,
  ESCAPE_FIELD_ID,
  getCsvTsvFieldDefinition,
  QUOTE_FIELD_ID,
  TRIM_SPACES_FIELD_ID,
} from './csv_tsv_field_definitions';
import { FieldDefinitions } from './fields/field_definitions';

const ADVANCED_FIELD_IDS = [
  QUOTE_FIELD_ID,
  ESCAPE_FIELD_ID,
  COLUMN_PREFIX_FIELD_ID,
  TRIM_SPACES_FIELD_ID,
] as const;

export function CsvTsvAdvancedSettings({ control }: { control: Control<CreateDatasetFormValues> }) {
  const format: DatasetFormatFormValue = useWatch({ control, name: 'settings.format' });
  const advancedFieldDefinitions = ADVANCED_FIELD_IDS.map((id) =>
    getCsvTsvFieldDefinition(format, id)
  );
  return (
    <div data-test-subj="createDatasetCsvTsvAdvancedSettings">
      <FieldDefinitions definitions={advancedFieldDefinitions} />
    </div>
  );
}

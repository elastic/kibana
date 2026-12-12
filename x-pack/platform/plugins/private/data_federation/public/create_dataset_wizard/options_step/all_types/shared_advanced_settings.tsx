/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Control } from 'react-hook-form';

import type { CreateDatasetFormValues } from '../../create_dataset_form_state';
import { getUniversalFieldDefinitions } from '../csv_tsv/csv_tsv_field_definitions';
import { FieldDefinitions } from '../csv_tsv/fields/field_definitions';
import { ErrorConfig } from './fields/error_config';

const UNIVERSAL_ADVANCED_FIELD_DEFINITIONS = getUniversalFieldDefinitions().filter(
  ({ fieldSet }) => fieldSet === 'advanced'
);

export function SharedAdvancedSettings({ control }: { control: Control<CreateDatasetFormValues> }) {
  return (
    <div data-test-subj="createDatasetSharedAdvancedSettings">
      <FieldDefinitions definitions={UNIVERSAL_ADVANCED_FIELD_DEFINITIONS} />
      <ErrorConfig control={control} />
    </div>
  );
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { DatasetFormStoryProvider } from '../../../__stories__/dataset_form_story_provider';
import { fieldStoryDecorator } from '../../../__stories__/field_story_decorator';
import type { FieldFormValues } from '../../../create_dataset_form_state';
import { SKIP_ROWS_FIELD_ID } from '../field_ids';
import { FieldDefinitionNumberRow } from './field_definition_number_row';
import { DatasetFieldsService } from '../../dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();

type StoryArgs = Pick<FieldFormValues, 'skip_rows'>;

const skipRowsDefinition = datasetFieldsService.getFileTypeFieldDefinition(
  'csv',
  SKIP_ROWS_FIELD_ID
);

const meta: Meta<StoryArgs> = {
  title: 'data_federation/Fields/FieldDefinitionNumberRow',
  decorators: [fieldStoryDecorator],
  args: { skip_rows: '' },
  render: (args) => (
    <DatasetFormStoryProvider fieldValues={args}>
      {() => <FieldDefinitionNumberRow definition={skipRowsDefinition} />}
    </DatasetFormStoryProvider>
  ),
};

export default meta;
type Story = StoryObj<StoryArgs>;

export const SkipRowsEmpty: Story = {};

export const SkipRowsWithValue: Story = {
  args: { skip_rows: '3' },
};

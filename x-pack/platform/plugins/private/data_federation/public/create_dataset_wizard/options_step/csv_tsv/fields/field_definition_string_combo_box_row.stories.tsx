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
import { ENCODING_FIELD_ID } from '../field_ids';
import { FieldDefinitionStringComboBoxRow } from './field_definition_string_combo_box_row';
import { DatasetFieldsService } from '../../dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();

type StoryArgs = Pick<FieldFormValues, 'encoding'>;

const encodingDefinition = datasetFieldsService.getFileTypeFieldDefinition(
  'csv',
  ENCODING_FIELD_ID
);

const meta: Meta<StoryArgs> = {
  title: 'data_federation/Fields/FieldDefinitionStringComboBoxRow',
  decorators: [fieldStoryDecorator],
  args: { encoding: '' },
  render: (args) => (
    <DatasetFormStoryProvider fieldValues={args}>
      {() => <FieldDefinitionStringComboBoxRow definition={encodingDefinition} />}
    </DatasetFormStoryProvider>
  ),
};

export default meta;
type Story = StoryObj<StoryArgs>;

export const EncodingEmpty: Story = {};

export const EncodingPreset: Story = {
  args: { encoding: 'UTF-8' },
};

export const EncodingCustom: Story = {
  args: { encoding: 'Shift_JIS' },
};

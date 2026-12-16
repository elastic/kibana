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
import { HEADER_ROW_FIELD_ID, TRIM_SPACES_FIELD_ID } from '../field_ids';
import { FieldDefinitionBooleanRow } from './field_definition_boolean_row';
import { DatasetFieldsService } from '../../dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();

type StoryArgs = Pick<FieldFormValues, 'trim_spaces'>;

const trimSpacesDefinition = datasetFieldsService.getFileTypeFieldDefinition(
  'csv',
  TRIM_SPACES_FIELD_ID
);

const meta: Meta<StoryArgs> = {
  title: 'data_federation/Fields/FieldDefinitionBooleanRow',
  decorators: [fieldStoryDecorator],
  args: { trim_spaces: '' },
  argTypes: {
    trim_spaces: { control: 'select', options: ['', 'true', 'false'] },
  },
  render: (args) => (
    <DatasetFormStoryProvider fieldValues={args}>
      {() => <FieldDefinitionBooleanRow definition={trimSpacesDefinition} />}
    </DatasetFormStoryProvider>
  ),
};

export default meta;
type Story = StoryObj<StoryArgs>;

export const TrimSpacesEmpty: Story = {};

export const TrimSpacesEnabled: Story = {
  args: { trim_spaces: 'true' },
};

const headerRowDefinition = datasetFieldsService.getFileTypeFieldDefinition(
  'csv',
  HEADER_ROW_FIELD_ID
);

export const HeaderRowWithOptionDescriptions: Story = {
  render: () => (
    <DatasetFormStoryProvider fieldValues={{ header_row: 'false' }}>
      {() => <FieldDefinitionBooleanRow definition={headerRowDefinition} />}
    </DatasetFormStoryProvider>
  ),
};

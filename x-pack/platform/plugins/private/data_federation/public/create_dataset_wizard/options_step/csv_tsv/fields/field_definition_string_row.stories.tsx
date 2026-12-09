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
import type { CreateDatasetSettingsFormValues } from '../../../create_dataset_form_state';
import { COLUMN_PREFIX_FIELD_ID, getCsvTsvFieldDefinition } from '../csv_tsv_field_definitions';
import { FieldDefinitionStringRow } from './field_definition_string_row';

type StoryArgs = Pick<CreateDatasetSettingsFormValues, 'column_prefix'>;

const columnPrefixDefinition = getCsvTsvFieldDefinition('csv', COLUMN_PREFIX_FIELD_ID);

const meta: Meta<StoryArgs> = {
  title: 'data_federation/Fields/FieldDefinitionStringRow',
  decorators: [fieldStoryDecorator],
  args: { column_prefix: '' },
  render: (args) => (
    <DatasetFormStoryProvider settings={args}>
      {() => <FieldDefinitionStringRow definition={columnPrefixDefinition} />}
    </DatasetFormStoryProvider>
  ),
};

export default meta;
type Story = StoryObj<StoryArgs>;

export const ColumnPrefixEmpty: Story = {};

export const ColumnPrefixFilled: Story = {
  args: { column_prefix: 'field' },
};

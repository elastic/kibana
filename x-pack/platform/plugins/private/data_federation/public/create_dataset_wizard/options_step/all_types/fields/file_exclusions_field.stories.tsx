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
import { FileExclusionsField } from './file_exclusions_field';

type StoryArgs = Pick<CreateDatasetSettingsFormValues, 'file_exclusions_mode' | 'file_exclusions'>;

const meta: Meta<StoryArgs> = {
  title: 'data_federation/Fields/FileExclusionsField',
  decorators: [fieldStoryDecorator],
  args: { file_exclusions_mode: 'default', file_exclusions: [] },
  argTypes: {
    file_exclusions_mode: { control: 'inline-radio', options: ['default', 'custom'] },
  },
  render: (args) => (
    <DatasetFormStoryProvider settings={args}>
      {(control) => <FileExclusionsField control={control} />}
    </DatasetFormStoryProvider>
  ),
};

export default meta;
type Story = StoryObj<StoryArgs>;

export const DefaultExclusions: Story = {};

export const CustomExclusions: Story = {
  args: { file_exclusions_mode: 'custom', file_exclusions: ['**/tmp/**', '**/*.bak'] },
};

export const CustomEmptyExcludesNothing: Story = {
  args: { file_exclusions_mode: 'custom', file_exclusions: [] },
};

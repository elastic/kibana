/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentProps } from 'react';
import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import { useArgs } from '@storybook/preview-api';

import { fieldStoryDecorator } from '../../../__stories__/field_story_decorator';
import type { ComboBoxChange } from '../../../components/combo_box_selection_validity';
import { isDatasetBooleanString } from '../../../create_dataset_form_state';
import { getCsvTsvFieldDefinition, TRIM_SPACES_FIELD_ID } from '../csv_tsv_field_definitions';
import { FieldDefinitionComboBoxRow } from './field_definition_combo_box_row';

type FieldDefinitionComboBoxRowProps = ComponentProps<typeof FieldDefinitionComboBoxRow>;

const meta: Meta<typeof FieldDefinitionComboBoxRow> = {
  component: FieldDefinitionComboBoxRow,
  title: 'data_federation/Fields/FieldDefinitionComboBoxRow',
  decorators: [fieldStoryDecorator],
  args: {
    definition: getCsvTsvFieldDefinition(TRIM_SPACES_FIELD_ID),
    format: 'csv',
    isValue: isDatasetBooleanString,
    value: '',
    onChange: action('onChange'),
    onBlur: action('onBlur'),
    'data-test-subj': 'createDatasetSettingsTrimSpaces',
  },
  argTypes: {
    value: { control: 'select', options: ['', 'true', 'false'] },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs<FieldDefinitionComboBoxRowProps>();
    const onChange = (change: ComboBoxChange<string>) => {
      args.onChange(change);
      updateArgs({ value: change.value });
    };
    return <FieldDefinitionComboBoxRow {...args} onChange={onChange} />;
  },
};

export default meta;
type Story = StoryObj<typeof FieldDefinitionComboBoxRow>;

export const TrimSpacesEmpty: Story = {};

export const TrimSpacesEnabled: Story = {
  args: { value: 'true' },
};

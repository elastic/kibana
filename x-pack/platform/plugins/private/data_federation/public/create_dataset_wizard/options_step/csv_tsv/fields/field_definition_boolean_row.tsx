/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';

import type { DatasetBooleanString } from '../../../../../common/dataset_types';
import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import { isDatasetBooleanString } from '../../../create_dataset_form_state';
import type { EuiComboBoxNoCustomOptionOption } from '../../../components/eui_combo_box_no_custom_option';
import {
  getFieldOptionDescription,
  getFieldTestSubj,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';
import { FieldDefinitionComboBoxRow } from './field_definition_combo_box_row';

const BOOLEAN_OPTIONS: ReadonlyArray<EuiComboBoxNoCustomOptionOption<DatasetBooleanString>> = [
  { value: 'true', label: createDatasetWizardStrings.trueLabel },
  { value: 'false', label: createDatasetWizardStrings.falseLabel },
];

/**
 * Combo box row for a boolean field definition with True and False options, described by the
 * definition's options with matching values.
 */
export function FieldDefinitionBooleanRow({ definition }: { definition: FieldDefinition }) {
  const { id, valueType, defaultValue } = definition;
  if (valueType !== 'boolean') {
    throw new Error(`field definition ${id} is not a boolean field`);
  }

  const options = useMemo((): ReadonlyArray<
    EuiComboBoxNoCustomOptionOption<DatasetBooleanString>
  > => {
    const testSubj = getFieldTestSubj(definition);
    return BOOLEAN_OPTIONS.map((option) => {
      const definitionOption = definition.options?.find(({ value }) => value === option.value);
      return {
        ...option,
        description: definitionOption
          ? getFieldOptionDescription(definition, definitionOption)
          : undefined,
        'data-test-subj': `${testSubj}Option-${option.value}`,
      };
    });
  }, [definition]);

  return (
    <FieldDefinitionComboBoxRow
      definition={definition}
      defaultValue={defaultValue}
      isValue={isDatasetBooleanString}
      options={options}
    />
  );
}

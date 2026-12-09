/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { DatasetBooleanString } from '../../../../../common/dataset_types';
import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import { isDatasetBooleanString } from '../../../create_dataset_form_state';
import type { EuiComboBoxNoCustomOptionOption } from '../../../components/eui_combo_box_no_custom_option';
import type { FieldDefinition } from '../csv_tsv_field_definitions';
import { FieldDefinitionComboBoxRow } from './field_definition_combo_box_row';

const BOOLEAN_OPTIONS: ReadonlyArray<EuiComboBoxNoCustomOptionOption<DatasetBooleanString>> = [
  { value: 'true', label: createDatasetWizardStrings.trueLabel },
  { value: 'false', label: createDatasetWizardStrings.falseLabel },
];

/** Combo box row for a boolean `csv_tsv_fields.json` definition with True and False options. */
export function FieldDefinitionBooleanRow({ definition }: { definition: FieldDefinition }) {
  const { id, valueType, defaultValue } = definition;
  if (valueType !== 'boolean') {
    throw new Error(`CSV/TSV field definition ${id} is not a boolean field`);
  }
  if (typeof defaultValue !== 'string') {
    throw new Error(`CSV/TSV field definition ${id} needs a single default value`);
  }
  return (
    <FieldDefinitionComboBoxRow
      definition={definition}
      defaultValue={defaultValue}
      isValue={isDatasetBooleanString}
      options={BOOLEAN_OPTIONS}
    />
  );
}

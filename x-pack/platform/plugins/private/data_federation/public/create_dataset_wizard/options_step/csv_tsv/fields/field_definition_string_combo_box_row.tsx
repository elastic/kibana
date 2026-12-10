/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiBadge } from '@elastic/eui';
import { useController } from 'react-hook-form';

import { createDatasetWizardStrings } from '../../../create_dataset_wizard_i18n';
import {
  EuiComboBoxWithCustomOption,
  type ComboBoxPresetOption,
} from '../../../components/eui_combo_box_with_custom_option';
import {
  getFieldLabel,
  getFieldOptionLabel,
  getFieldPlaceholder,
  getFieldTestSubj,
  getStringFieldFormName,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';
import { FIELD_VALIDATION_RULES } from '../field_validation_rules';
import { FieldDefinitionFormRow } from './field_definition_form_row';

const assertStringField = ({ id, valueType }: FieldDefinition): void => {
  if (valueType !== 'string') {
    throw new Error(`CSV/TSV field definition ${id} is not a string field`);
  }
};

/**
 * Combo box row for a string CSV/TSV field definition whose options are presets; any other
 * non-blank value can be entered as a custom option.
 */
export function FieldDefinitionStringComboBoxRow({ definition }: { definition: FieldDefinition }) {
  assertStringField(definition);
  const { defaultValue, validator } = definition;
  const { field, fieldState } = useController({
    name: getStringFieldFormName(definition),
    rules: validator ? FIELD_VALIDATION_RULES[validator] : undefined,
  });
  const { value, onChange, onBlur } = field;
  const error = fieldState.error?.message;
  const testSubj = getFieldTestSubj(definition);

  const presetOptions = useMemo(
    (): readonly ComboBoxPresetOption[] =>
      (definition.options ?? []).map((option) => ({
        value: option.value,
        label: getFieldOptionLabel(definition, option),
        'data-test-subj': `${testSubj}Option-${option.value}`,
        append:
          option.value === defaultValue ? (
            <EuiBadge color="hollow">{createDatasetWizardStrings.defaultBadgeLabel}</EuiBadge>
          ) : undefined,
      })),
    [definition, defaultValue, testSubj]
  );

  return (
    <FieldDefinitionFormRow definition={definition} defaultValue={defaultValue} error={error}>
      <EuiComboBoxWithCustomOption
        value={typeof value === 'string' ? value : ''}
        onChange={(next) => onChange(next.trim())}
        onBlur={onBlur}
        presetOptions={presetOptions}
        placeholder={getFieldPlaceholder(definition)}
        aria-label={getFieldLabel(definition)}
        data-test-subj={testSubj}
      />
    </FieldDefinitionFormRow>
  );
}

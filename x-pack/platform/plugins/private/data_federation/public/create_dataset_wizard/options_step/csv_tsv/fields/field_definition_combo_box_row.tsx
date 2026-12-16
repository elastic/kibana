/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';

import { useComboBoxSelectionValidity } from '../../../components/combo_box_selection_validity';
import {
  EuiComboBoxNoCustomOption,
  type EuiComboBoxNoCustomOptionOption,
} from '../../../components/eui_combo_box_no_custom_option';
import type { DatasetField } from '../../dataset_field';
import { FIELD_VALIDATION_RULES } from '../field_validation_rules';
import { FieldDefinitionFormRow } from './field_definition_form_row';

/**
 * Form row with a combo box restricted to the options of a CSV/TSV field definition,
 * bound to the form field the definition id names.
 */
export function FieldDefinitionComboBoxRow<T extends string>({
  definition,
  defaultValue,
  isValue,
  options: providedOptions,
}: {
  definition: DatasetField;
  /** Shown in the help text and marked with a default badge when it matches an option. */
  defaultValue?: string;
  /** Narrows definition option values to the form field's value type. */
  isValue: (candidate: string) => candidate is T;
  /** Used instead of the definition's options. */
  options?: ReadonlyArray<EuiComboBoxNoCustomOptionOption<T>>;
}) {
  const { validator } = definition;
  const { field, fieldState, onChange } = useComboBoxSelectionValidity({
    ...definition.getFormBinding(),
    deps: validator ? FIELD_VALIDATION_RULES[validator]?.deps : undefined,
  });
  const testSubj = definition.getTestSubj();
  const { value: fieldValue, onBlur } = field;
  const value = typeof fieldValue === 'string' && isValue(fieldValue) ? fieldValue : '';
  const error = fieldState.error?.message;
  const label = definition.getLabel();
  const isInvalid = Boolean(error);

  const options = useMemo(
    (): ReadonlyArray<EuiComboBoxNoCustomOptionOption<T>> =>
      providedOptions ??
      (definition.options ?? []).flatMap((option) =>
        isValue(option.value)
          ? [
              {
                value: option.value,
                label: definition.getOptionLabel(option),
                description: definition.getOptionDescription(option),
                'data-test-subj': definition.getOptionTestSubj(option),
              },
            ]
          : []
      ),
    [definition, isValue, providedOptions]
  );

  return (
    <FieldDefinitionFormRow definition={definition} defaultValue={defaultValue} error={error}>
      <EuiComboBoxNoCustomOption
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        options={options}
        defaultValue={
          defaultValue !== undefined && isValue(defaultValue) ? defaultValue : undefined
        }
        isInvalid={isInvalid}
        placeholder={definition.getPlaceholder()}
        aria-label={label}
        data-test-subj={testSubj}
      />
    </FieldDefinitionFormRow>
  );
}

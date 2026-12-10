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
import {
  getFieldFormBinding,
  getFieldLabel,
  getFieldOptionDescription,
  getFieldOptionLabel,
  getFieldOptionTestSubj,
  getFieldPlaceholder,
  getFieldTestSubj,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';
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
  definition: FieldDefinition;
  /** Shown in the help text and marked with a default badge when it matches an option. */
  defaultValue?: string;
  /** Narrows definition option values to the form field's value type. */
  isValue: (candidate: string) => candidate is T;
  /** Used instead of the definition's options. */
  options?: ReadonlyArray<EuiComboBoxNoCustomOptionOption<T>>;
}) {
  const { validator } = definition;
  const { field, fieldState, onChange } = useComboBoxSelectionValidity({
    ...getFieldFormBinding(definition),
    deps: validator ? FIELD_VALIDATION_RULES[validator]?.deps : undefined,
  });
  const testSubj = getFieldTestSubj(definition);
  const { value: fieldValue, onBlur } = field;
  const value = typeof fieldValue === 'string' && isValue(fieldValue) ? fieldValue : '';
  const error = fieldState.error?.message;
  const label = getFieldLabel(definition);
  const isInvalid = Boolean(error);

  const options = useMemo(
    (): ReadonlyArray<EuiComboBoxNoCustomOptionOption<T>> =>
      providedOptions ??
      (definition.options ?? []).flatMap((option) =>
        isValue(option.value)
          ? [
              {
                value: option.value,
                label: getFieldOptionLabel(definition, option),
                description: getFieldOptionDescription(definition, option),
                'data-test-subj': getFieldOptionTestSubj(definition, option),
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
        placeholder={getFieldPlaceholder(definition)}
        aria-label={label}
        data-test-subj={testSubj}
      />
    </FieldDefinitionFormRow>
  );
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiCode, EuiFormRow } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import { useComboBoxSelectionValidity } from '../../../components/combo_box_selection_validity';
import {
  EuiComboBoxNoCustomOption,
  type EuiComboBoxNoCustomOptionOption,
} from '../../../components/eui_combo_box_no_custom_option';
import { FormRowLabelWithInfo } from '../../../components/form_row_label_with_info';
import {
  getFieldFormBinding,
  getFieldInfoText,
  getFieldLabel,
  getFieldMessageId,
  getFieldOptionDescription,
  getFieldOptionLabel,
  getFieldPlaceholder,
  getFieldTestSubj,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';

/**
 * Form row with a combo box restricted to the options of a `csv_tsv_fields.json` definition,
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
  defaultValue: string;
  /** Narrows definition option values to the form field's value type. */
  isValue: (candidate: string) => candidate is T;
  /** Used instead of the definition's options. */
  options?: ReadonlyArray<EuiComboBoxNoCustomOptionOption<T>>;
}) {
  const { field, fieldState, onChange } = useComboBoxSelectionValidity(
    getFieldFormBinding(definition)
  );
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
              },
            ]
          : []
      ),
    [definition, isValue, providedOptions]
  );

  return (
    <EuiFormRow
      label={<FormRowLabelWithInfo label={label} infoText={getFieldInfoText(definition)} />}
      helpText={
        <FormattedMessage
          id={getFieldMessageId(definition.id, 'helpText')}
          defaultMessage={definition.helpText}
          values={{ defaultValue: <EuiCode>{defaultValue}</EuiCode> }}
        />
      }
      fullWidth
      isInvalid={isInvalid}
      error={error}
    >
      <EuiComboBoxNoCustomOption
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        options={options}
        defaultValue={isValue(defaultValue) ? defaultValue : undefined}
        isInvalid={isInvalid}
        placeholder={getFieldPlaceholder(definition)}
        aria-label={label}
        data-test-subj={getFieldTestSubj(definition)}
      />
    </EuiFormRow>
  );
}

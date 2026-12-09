/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiCode, EuiFormRow } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import type { DatasetFormatFormValue } from '../../../create_dataset_form_state';
import type { ComboBoxChange } from '../../../components/combo_box_selection_validity';
import {
  EuiComboBoxNoCustomOption,
  type EuiComboBoxNoCustomOptionOption,
} from '../../../components/eui_combo_box_no_custom_option';
import { FormRowLabelWithInfo } from '../../../components/form_row_label_with_info';
import {
  getFieldDefaultValue,
  getFieldInfoText,
  getFieldLabel,
  getFieldMessageId,
  getFieldOptionDescription,
  getFieldOptionLabel,
  getFieldPlaceholder,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';

/** Form row with a combo box restricted to the options of a `csv_tsv_fields.json` definition. */
export function FieldDefinitionComboBoxRow<T extends string>({
  definition,
  format,
  isValue,
  value,
  onChange,
  onBlur,
  error,
  'data-test-subj': dataTestSubj,
}: {
  definition: FieldDefinition;
  format: DatasetFormatFormValue;
  /** Narrows definition option values to the form field's value type. */
  isValue: (candidate: string) => candidate is T;
  value: T | '';
  onChange: (next: ComboBoxChange<T | ''>) => void;
  onBlur: () => void;
  error?: string;
  'data-test-subj': string;
}) {
  const label = getFieldLabel(definition);
  const defaultValue = getFieldDefaultValue(definition, format);
  const isInvalid = Boolean(error);

  const options = useMemo(
    (): Array<EuiComboBoxNoCustomOptionOption<T>> =>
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
    [definition, isValue]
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
        data-test-subj={dataTestSubj}
      />
    </EuiFormRow>
  );
}

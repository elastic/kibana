/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { get } from 'lodash';
import React, { useState, useCallback } from 'react';
import useMount from 'react-use/lib/useMount';

import type { EuiComboBoxOptionOption } from '@elastic/eui';
import { EuiComboBox, EuiFormRow } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { IAggConfig, IFieldParamType } from '@kbn/data-plugin/public';
import { KBN_FIELD_TYPES } from '@kbn/data-plugin/public';
import type { DataViewField } from '@kbn/data-views-plugin/public';
import { formatListAsProse, parseCommaSeparatedList, useValidation } from './utils';
import type { AggParamEditorProps } from '../agg_param_props';
import type { ComboBoxGroupedOptions } from '../../utils';

const label = i18n.translate('visDefaultEditor.controls.field.fieldLabel', {
  defaultMessage: 'Field',
});

export interface FieldParamEditorProps extends AggParamEditorProps<DataViewField> {
  customError?: string;
  customLabel?: string;
}

function FieldParamEditor({
  agg,
  aggParam,
  customError,
  customLabel,
  indexedFields = [],
  showValidation,
  value,
  setTouched,
  setValidity,
  setValue,
}: FieldParamEditorProps) {
  const [isDirty, setIsDirty] = useState(false);
  const selectedOptions: ComboBoxGroupedOptions<DataViewField> = value
    ? [{ label: value.displayName, target: value, key: value.name }]
    : [];

  const onChange = (options: EuiComboBoxOptionOption[]) => {
    const selectedOption: DataViewField | undefined = get(options, '0.target');
    if (!(aggParam.required && !selectedOption)) {
      setValue(selectedOption);
    }

    if (aggParam.onChange) {
      aggParam.onChange(agg);
    }
  };
  const errors = customError ? [customError] : [];
  let showErrorMessageImmediately = false;

  if (!indexedFields.length) {
    errors.push(
      i18n.translate('visDefaultEditor.controls.field.noCompatibleFieldsDescription', {
        defaultMessage:
          'The index pattern {indexPatternTitle} does not contain any of the following compatible field types: {fieldTypes}',
        values: {
          indexPatternTitle: agg.getIndexPattern && agg.getIndexPattern().title,
          fieldTypes: getFieldTypesString(agg),
        },
      })
    );
  }

  if (value && value.type === KBN_FIELD_TYPES.MISSING) {
    errors.push(
      i18n.translate('visDefaultEditor.controls.field.fieldIsNotExists', {
        defaultMessage:
          'The field "{fieldParameter}" associated with this object no longer exists in the index pattern. Please use another field.',
        values: {
          fieldParameter: value.name,
        },
      })
    );
    showErrorMessageImmediately = true;
  } else if (
    value &&
    !getFieldTypes(agg).find((type: string) => type === value.type || type === '*')
  ) {
    errors.push(
      i18n.translate('visDefaultEditor.controls.field.invalidFieldForAggregation', {
        defaultMessage:
          'Saved field "{fieldParameter}" of index pattern "{indexPatternTitle}" is invalid for use with this aggregation. Please select a new field.',
        values: {
          fieldParameter: value?.name,
          indexPatternTitle: agg.getIndexPattern && agg.getIndexPattern().title,
        },
      })
    );
    showErrorMessageImmediately = true;
  }

  const isValid = !!value && !errors.length && !isDirty;
  // we show an error message right away if there is no compatible fields
  const showErrorMessage =
    (showValidation || !indexedFields.length || showErrorMessageImmediately) && !isValid;

  // Display-only messages for the empty / partially typed states (no other error applies).
  const errorMessages = [...errors];

  if (!errors.length) {
    if (isDirty) {
      errorMessages.push(
        i18n.translate('visDefaultEditor.controls.field.selectValidFieldError', {
          defaultMessage: 'Please select a valid field.',
        })
      );
    } else if (!value) {
      errorMessages.push(
        i18n.translate('visDefaultEditor.controls.field.selectFieldError', {
          defaultMessage: 'Field is required.',
        })
      );
    }
  }

  useValidation(setValidity, isValid);
  useMount(() => {
    // set field if only one available
    if (indexedFields.length !== 1) {
      return;
    }

    const indexedField = indexedFields[0];

    if (!('options' in indexedField)) {
      setValue(indexedField.target);
    } else if (indexedField.options.length === 1) {
      setValue(indexedField.options[0].target);
    }
  });

  const onSearchChange = useCallback((searchValue: string) => setIsDirty(Boolean(searchValue)), []);

  return (
    <EuiFormRow
      label={customLabel || label}
      isInvalid={showErrorMessage}
      fullWidth={true}
      error={errorMessages}
      display="rowCompressed"
    >
      <EuiComboBox
        compressed
        placeholder={i18n.translate('visDefaultEditor.controls.field.selectFieldPlaceholder', {
          defaultMessage: 'Select a field',
        })}
        options={indexedFields}
        isDisabled={!indexedFields.length}
        selectedOptions={selectedOptions}
        singleSelection={{ asPlainText: true }}
        isClearable={false}
        isInvalid={showErrorMessage}
        onChange={onChange}
        onBlur={setTouched}
        onSearchChange={onSearchChange}
        sortMatchesBy="startsWith"
        data-test-subj="visDefaultEditorField"
        fullWidth={true}
      />
    </EuiFormRow>
  );
}

function getFieldTypesString(agg: IAggConfig) {
  return formatListAsProse(getFieldTypes(agg), { inclusive: false });
}

function getFieldTypes(agg: IAggConfig) {
  const param = (get(agg, 'type.params', []).find((p) => p.name === 'field') ||
    {}) as IFieldParamType;
  return parseCommaSeparatedList(param.filterFieldTypes || []);
}

export { FieldParamEditor };

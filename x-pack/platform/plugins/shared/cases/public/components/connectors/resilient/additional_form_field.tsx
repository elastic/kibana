/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useCallback, useMemo } from 'react';
import moment, { type Moment } from 'moment';
import {
  EuiComboBox,
  type EuiComboBoxOptionOption,
  EuiFormRow,
  type EuiComboBoxProps,
  type EuiSelectOption,
} from '@elastic/eui';
import {
  type FieldHook,
  UseField,
  type UseFieldProps,
} from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import {
  CheckBoxField,
  DatePickerField,
  NumericField,
  TextAreaField,
  TextField,
  SelectField,
} from '@kbn/es-ui-shared-plugin/static/forms/components';
import type { ResilientFieldMetadata } from './types';

interface AdditionalFieldProps {
  path: string;
  label: string;
  field: ResilientFieldMetadata;
  'data-test-subj': string;
}

const AdditionalGenericField = React.memo<
  AdditionalFieldProps & { Component: UseFieldProps<unknown>['component'] }
>(({ path, label, 'data-test-subj': dataTestSubj, Component, field }) => {
  const fieldProps = useMemo(() => {
    return {
      config: { defaultValue: '', label },
      componentProps: {
        euiFieldProps: {
          display: 'center',
          'data-test-subj': dataTestSubj,
          required: field.required === 'always',
        },
      },
    };
  }, [label, dataTestSubj, field]);
  return (
    <UseField<string>
      path={path}
      config={fieldProps.config}
      component={Component}
      componentProps={fieldProps.componentProps}
    />
  );
});
AdditionalGenericField.displayName = 'AdditionalGenericField';

const AdditionalDateField = React.memo<AdditionalFieldProps & { showTimeSelect: boolean }>(
  ({ path, label, 'data-test-subj': dataTestSubj, showTimeSelect, field }) => {
    const fieldProps = useMemo(() => {
      return {
        config: {
          label,
          // Fallback only: a value saved on the form takes precedence
          defaultValue: moment(),
          // Resilient saved values are epoch numbers (see formFieldToResilientFieldValue).
          deserializer: (value: Moment | number) =>
            typeof value === 'number' ? moment(value) : value,
        },
        componentProps: {
          euiFieldProps: {
            'data-test-subj': dataTestSubj,
            showTimeSelect,
            required: field.required === 'always',
          },
        },
      };
    }, [label, dataTestSubj, showTimeSelect, field]);
    return (
      <UseField<Moment | number>
        path={path}
        config={fieldProps.config}
        component={DatePickerField}
        componentProps={fieldProps.componentProps}
      />
    );
  }
);
AdditionalDateField.displayName = 'AdditionalDateField';

const AdditionalSelectField = React.memo<AdditionalFieldProps>(
  ({ path, label, 'data-test-subj': dataTestSubj, field }) => {
    const fieldProps = useMemo(() => {
      const calculatedOptions = (field.values || []).reduce<{
        options: EuiSelectOption[];
        defaultValue: number | undefined;
      }>(
        (acc, val) => {
          acc.options.push({
            label: val.label,
            text: val.label,
            value: val.value,
          });
          if (!acc.defaultValue && val.default) {
            acc.defaultValue = parseInt(val.value as string, 10);
          }
          return acc;
        },
        { options: [], defaultValue: undefined }
      );
      return {
        // The connector default goes on `config`, not the `defaultValue` prop: the prop
        // outranks the form's default value, which holds the user's saved value.
        config: { label, defaultValue: calculatedOptions.defaultValue },
        componentProps: {
          euiFieldProps: {
            'data-test-subj': dataTestSubj,
            hasNoInitialSelection: true,
            disabled: false,
            isLoading: false,
            required: field.required === 'always',
            options: calculatedOptions.options,
          },
        },
      };
    }, [label, dataTestSubj, field]);
    return (
      <UseField<number>
        path={path}
        config={fieldProps.config}
        component={SelectField}
        componentProps={fieldProps.componentProps}
      />
    );
  }
);
AdditionalSelectField.displayName = 'AdditionalSelectField';

interface InnerFieldProps {
  label: string;
  outerField: ResilientFieldMetadata;
  options: EuiComboBoxProps<string>['options'];
  'data-test-subj': string;
}
const AdditionalMultiSelectInnerField = React.memo<
  InnerFieldProps & {
    field: FieldHook<number[], number[]>;
  }
>(({ field, label, outerField, options, 'data-test-subj': dataTestSubj }) => {
  const onChangeComboBox = useCallback(
    (changedOptions: Array<EuiComboBoxOptionOption<string>>) => {
      field.setValue(changedOptions.map((option) => parseInt(option.value as string, 10)));
    },
    [field]
  );

  const selectedOptions = useMemo(() => {
    return field.value.map((val) => ({
      value: val.toString(),
      label:
        outerField.values?.find((type) => val.toString() === type.value.toString())?.label ?? '',
    }));
  }, [field.value, outerField.values]);

  return (
    <EuiFormRow label={label} isInvalid={false}>
      <EuiComboBox
        isInvalid={false}
        data-test-subj={dataTestSubj}
        isClearable={true}
        isDisabled={false}
        isLoading={false}
        onChange={onChangeComboBox}
        options={options}
        selectedOptions={selectedOptions}
      />
    </EuiFormRow>
  );
});
AdditionalMultiSelectInnerField.displayName = 'AdditionalMultiSelectInnerField';

const AdditionalMultiSelectField = React.memo<AdditionalFieldProps>(
  ({ path, label, 'data-test-subj': dataTestSubj, field }) => {
    const fieldProps = useMemo(() => {
      const preparedOptions = (field.values || []).reduce<{
        options: EuiComboBoxOptionOption<string>[];
        defaultValue: number[];
      }>(
        (acc, value) => {
          acc.options.push({
            label: value.label,
            value: value.value.toString(),
          });
          if (value.default === true) {
            acc.defaultValue.push(parseInt(value.value as string, 10));
          }
          return acc;
        },
        { options: [], defaultValue: [] }
      );

      const componentProps: InnerFieldProps = {
        label,
        outerField: field,
        options: preparedOptions.options,
        'data-test-subj': dataTestSubj,
      };
      return {
        // Fallback only: a value saved on the form takes precedence (see AdditionalSelectField).
        config: { defaultValue: preparedOptions.defaultValue },
        componentProps,
      };
    }, [label, dataTestSubj, field]);

    return (
      <UseField<number[]>
        path={path}
        config={fieldProps.config}
        component={AdditionalMultiSelectInnerField}
        componentProps={fieldProps.componentProps}
      />
    );
  }
);
AdditionalMultiSelectField.displayName = 'AdditionalMultiSelectField';

/** Resilient input types that `AdditionalFormField` can render. Keep in sync with its `switch`. */
export const SUPPORTED_INPUT_TYPES: ReadonlySet<string> = new Set([
  'text',
  'textarea',
  'datetimepicker',
  'datepicker',
  'boolean',
  'number',
  'select',
  'select_owner',
  'multiselect',
]);

export interface AdditionalFormFieldProps {
  field: ResilientFieldMetadata;
}
export const AdditionalFormField = React.memo<AdditionalFormFieldProps>(({ field }) => {
  const path = field.name;
  const dataTestSubj = `resilientAdditionalField-${field.name}`;
  const props: AdditionalFieldProps = useMemo(() => {
    return {
      path,
      label: field.text,
      field,
      'data-test-subj': dataTestSubj,
    };
  }, [path, field, dataTestSubj]);
  switch (field.input_type) {
    case 'text':
      return <AdditionalGenericField {...props} Component={TextField} />;
    case 'textarea':
      return <AdditionalGenericField {...props} Component={TextAreaField} />;
    case 'datetimepicker':
      return <AdditionalDateField {...props} showTimeSelect={true} />;
    case 'datepicker':
      return <AdditionalDateField {...props} showTimeSelect={false} />;
    case 'boolean':
      return <AdditionalGenericField {...props} Component={CheckBoxField} />;
    case 'number':
      return <AdditionalGenericField {...props} Component={NumericField} />;
    case 'select':
    case 'select_owner':
      return <AdditionalSelectField {...props} />;
    case 'multiselect':
      return <AdditionalMultiSelectField {...props} />;
  }
  return null;
});

AdditionalFormField.displayName = 'AdditionalFormField';

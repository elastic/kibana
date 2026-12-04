/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { UseField } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { TextField, HiddenField } from '@kbn/es-ui-shared-plugin/static/forms/components';

import * as i18n from './translations';

interface FormFieldsProps {
  isSubmitting?: boolean;
  showValuePattern?: boolean;
}

const FormFieldsComponent: React.FC<FormFieldsProps> = ({
  isSubmitting,
  showValuePattern = true,
}) => {
  const labelFieldProps = useMemo(
    () => ({
      euiFieldProps: {
        'data-test-subj': 'observable-type-label-input',
        fullWidth: true,
        // Setting autoFocus to false in order to preserve the correct focus when modal is closed
        autoFocus: false,
        isLoading: isSubmitting,
      },
    }),
    [isSubmitting]
  );

  const valuePatternProps = useMemo(
    () => ({
      euiFieldProps: {
        'data-test-subj': 'observable-type-value-pattern-input',
        fullWidth: true,
        autoFocus: false,
        isLoading: isSubmitting,
        placeholder: i18n.VALUE_PATTERN_PLACEHOLDER,
      },
    }),
    [isSubmitting]
  );

  return (
    <>
      <UseField path="key" component={HiddenField} />
      <UseField path="label" component={TextField} componentProps={labelFieldProps} />
      {showValuePattern && (
        <UseField path="valuePattern" component={TextField} componentProps={valuePatternProps} />
      )}
    </>
  );
};

FormFieldsComponent.displayName = 'FormFields';

export const FormFields = memo(FormFieldsComponent);

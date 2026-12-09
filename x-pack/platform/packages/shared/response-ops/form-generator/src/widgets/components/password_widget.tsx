/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { EuiFieldPasswordProps } from '@elastic/eui';
import { UseField, useFormContext } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import type { z } from '@kbn/zod/v4';
import { PasswordField as FormPasswordField } from '@kbn/es-ui-shared-plugin/static/forms/components';
import type { FieldHook } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import type { BaseWidgetProps } from '../types';

type PasswordWidgetProps = BaseWidgetProps<z.ZodString, EuiFieldPasswordProps>;

// Shows validation errors only once the user has typed, left the field or submitted the form, so
// an empty required field is not red on first render.
const TouchAwarePasswordField = ({
  field,
  euiFieldProps,
  ...rest
}: {
  field: FieldHook;
  euiFieldProps?: Record<string, unknown>;
  [key: string]: unknown;
}) => {
  const [isTouched, setIsTouched] = useState(false);
  const { isSubmitted } = useFormContext();
  const showErrors = isTouched || !field.isPristine || isSubmitted;
  return (
    <FormPasswordField
      {...rest}
      field={showErrors ? field : { ...field, errors: [] }}
      euiFieldProps={{
        ...euiFieldProps,
        onBlur: (event: React.FocusEvent<HTMLInputElement>) => {
          setIsTouched(true);
          (
            euiFieldProps?.onBlur as ((e: React.FocusEvent<HTMLInputElement>) => void) | undefined
          )?.(event);
        },
      }}
    />
  );
};

export const PasswordWidget: React.FC<PasswordWidgetProps> = ({
  path,
  schema,
  fieldProps,
  fieldConfig,
  formConfig,
}) => {
  return (
    <UseField
      path={path}
      component={TouchAwarePasswordField}
      config={{ ...fieldConfig }}
      componentProps={{
        ...fieldProps,
        euiFieldProps: {
          type: 'dual',
          ...fieldProps?.euiFieldProps,
        },
      }}
    />
  );
};

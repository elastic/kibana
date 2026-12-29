/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { UseField } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { TextField } from '@kbn/es-ui-shared-plugin/static/forms/components';
import { fieldsConfig, normalizeValueType, validationsFactory } from './fields_config';
import * as i18n from './translations';

const GENERIC_TYPE_KEY = 'generic';

const euiFieldProps = {
  'data-test-subj': 'observable-value-field',
  placeholder: i18n.SELECT_OBSERVABLE_VALUE_PLACEHOLDER,
};

export interface ObservableValueFieldProps {
  typeKey: string;
  typeLabel?: string;
}

/**
 * Renders the value field with the validation of the observable type.
 * The error message names the type, so the user knows which format the value must have.
 */
export const ObservableValueField = memo(({ typeKey, typeLabel }: ObservableValueFieldProps) => {
  const normalizedTypeKey = normalizeValueType(typeKey);

  const config = useMemo(
    () => ({
      ...fieldsConfig.value[normalizedTypeKey],
      validations: validationsFactory(
        normalizedTypeKey === GENERIC_TYPE_KEY ? undefined : normalizedTypeKey,
        i18n.INVALID_VALUE(typeLabel ?? i18n.GENERIC_OBSERVABLE_TYPE)
      ),
    }),
    [normalizedTypeKey, typeLabel]
  );

  return (
    <UseField
      key={typeKey}
      path="value"
      component={TextField}
      componentProps={{ euiFieldProps }}
      config={config}
    />
  );
});

ObservableValueField.displayName = 'ObservableValueField';

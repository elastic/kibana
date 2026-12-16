/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFieldNumber } from '@elastic/eui';
import { useController, useFormContext } from 'react-hook-form';

import type { DatasetField } from '../../dataset_field';
import { FIELD_VALIDATION_RULES } from '../field_validation_rules';
import { FieldDefinitionFormRow } from './field_definition_form_row';

const assertNumberField = ({ id, valueType }: DatasetField): void => {
  if (valueType !== 'number') {
    throw new Error(`field definition ${id} is not a number field`);
  }
};

/**
 * Number input row for a number field definition, bound to the text form field its id names.
 * The value is validated as it changes so an invalid number is flagged while typing.
 */
export function FieldDefinitionNumberRow({ definition }: { definition: DatasetField }) {
  assertNumberField(definition);
  const { defaultValue, min, max, step, validator } = definition;
  const formName = definition.getFormName();
  const { trigger } = useFormContext();
  const { field, fieldState } = useController({
    name: formName,
    rules: validator ? FIELD_VALIDATION_RULES[validator] : undefined,
  });
  const { value, onChange, name, ref } = field;
  const error = fieldState.error?.message;

  return (
    <FieldDefinitionFormRow definition={definition} defaultValue={defaultValue} error={error}>
      <EuiFieldNumber
        data-test-subj={definition.getTestSubj()}
        fullWidth
        min={min}
        max={max}
        step={step}
        placeholder={definition.getPlaceholder()}
        isInvalid={Boolean(error)}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => {
          onChange(e.target.value);
          trigger(formName);
        }}
        name={name}
        inputRef={ref}
      />
    </FieldDefinitionFormRow>
  );
}

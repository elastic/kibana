/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFieldNumber } from '@elastic/eui';
import { useController, useFormContext } from 'react-hook-form';

import {
  getFieldPlaceholder,
  getFieldTestSubj,
  getStringFieldFormName,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';
import { FIELD_VALIDATION_RULES } from '../field_validation_rules';
import { FieldDefinitionFormRow } from './field_definition_form_row';

const assertNumberField = ({ id, valueType }: FieldDefinition): void => {
  if (valueType !== 'number') {
    throw new Error(`field definition ${id} is not a number field`);
  }
};

/**
 * Number input row for a number field definition, bound to the text form field its id names.
 * The value is validated as it changes so an invalid number is flagged while typing.
 */
export function FieldDefinitionNumberRow({ definition }: { definition: FieldDefinition }) {
  assertNumberField(definition);
  const { defaultValue, min, max, step, validator } = definition;
  const formName = getStringFieldFormName(definition);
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
        data-test-subj={getFieldTestSubj(definition)}
        fullWidth
        min={min}
        max={max}
        step={step}
        placeholder={getFieldPlaceholder(definition)}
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

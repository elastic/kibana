/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFieldText } from '@elastic/eui';
import { useController } from 'react-hook-form';

import {
  getFieldPlaceholder,
  getFieldTestSubj,
  getStringFieldFormName,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';
import { CSV_TSV_FIELD_VALIDATION_RULES } from '../csv_tsv_field_validation_rules';
import { FieldDefinitionFormRow } from './field_definition_form_row';

const assertStringField = ({ id, valueType }: FieldDefinition): void => {
  if (valueType !== 'string') {
    throw new Error(`CSV/TSV field definition ${id} is not a string field`);
  }
};

/** Text input row for a string CSV/TSV field definition, bound to the form field its id names. */
export function FieldDefinitionStringRow({ definition }: { definition: FieldDefinition }) {
  assertStringField(definition);
  const { defaultValue, maxLength, validator } = definition;
  const { field, fieldState } = useController({
    name: getStringFieldFormName(definition),
    rules: validator ? CSV_TSV_FIELD_VALIDATION_RULES[validator] : undefined,
  });
  const { value, onChange, name, ref } = field;
  const error = fieldState.error?.message;

  return (
    <FieldDefinitionFormRow definition={definition} defaultValue={defaultValue} error={error}>
      <EuiFieldText
        data-test-subj={getFieldTestSubj(definition)}
        fullWidth
        placeholder={getFieldPlaceholder(definition)}
        maxLength={maxLength}
        isInvalid={Boolean(error)}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        name={name}
        inputRef={ref}
      />
    </FieldDefinitionFormRow>
  );
}

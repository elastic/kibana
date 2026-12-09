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
  getFieldFormName,
  getFieldPlaceholder,
  getFieldTestSubj,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';
import { FieldDefinitionFormRow } from './field_definition_form_row';

const getStringDefaultValue = ({ id, valueType, defaultValue }: FieldDefinition): string => {
  if (valueType !== 'string') {
    throw new Error(`CSV/TSV field definition ${id} is not a string field`);
  }
  if (typeof defaultValue !== 'string') {
    throw new Error(`CSV/TSV field definition ${id} needs a single default value`);
  }
  return defaultValue;
};

/** Text input row for a string `csv_tsv_fields.json` definition, bound to the form field its id names. */
export function FieldDefinitionStringRow({ definition }: { definition: FieldDefinition }) {
  const defaultValue = getStringDefaultValue(definition);
  const { field, fieldState } = useController({ name: getFieldFormName(definition) });
  const { value, onChange, name, ref } = field;
  const error = fieldState.error?.message;

  return (
    <FieldDefinitionFormRow definition={definition} defaultValue={defaultValue} error={error}>
      <EuiFieldText
        data-test-subj={getFieldTestSubj(definition)}
        fullWidth
        placeholder={getFieldPlaceholder(definition)}
        isInvalid={Boolean(error)}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        name={name}
        inputRef={ref}
      />
    </FieldDefinitionFormRow>
  );
}

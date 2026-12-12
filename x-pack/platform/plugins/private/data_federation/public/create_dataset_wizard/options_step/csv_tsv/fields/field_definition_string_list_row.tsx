/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiComboBox } from '@elastic/eui';
import { useController } from 'react-hook-form';

import {
  getFieldLabel,
  getFieldListFormName,
  getFieldTestSubj,
  type FieldDefinition,
} from '../csv_tsv_field_definitions';
import { FieldDefinitionFormRow } from './field_definition_form_row';

const formatDefaultValues = (defaultValues: readonly string[]): string =>
  `[${defaultValues.map((value) => `"${value}"`).join(', ')}]`;

const assertStringListField = ({ id, valueType }: FieldDefinition): void => {
  if (valueType !== 'stringList') {
    throw new Error(`field definition ${id} is not a string list field`);
  }
};

/** Combo box row for a `stringList` field definition, accepting any number of custom values. */
export function FieldDefinitionStringListRow({ definition }: { definition: FieldDefinition }) {
  assertStringListField(definition);
  const { defaultValues } = definition;
  const { field } = useController({ name: getFieldListFormName(definition) });
  const { value, onChange, onBlur } = field;
  const values: string[] = Array.isArray(value) ? value : [];

  return (
    <FieldDefinitionFormRow
      definition={definition}
      defaultValue={defaultValues ? formatDefaultValues(defaultValues) : undefined}
    >
      <EuiComboBox
        noSuggestions
        delimiter=","
        selectedOptions={values.map((label) => ({ label }))}
        onCreateOption={(searchValue) => {
          const trimmed = searchValue.trim();
          if (!trimmed || values.includes(trimmed)) {
            return false;
          }
          onChange([...values, trimmed]);
        }}
        onChange={(options) => {
          onChange(options.map((option) => option.label));
        }}
        onBlur={onBlur}
        data-test-subj={getFieldTestSubj(definition)}
        fullWidth
        aria-label={getFieldLabel(definition)}
      />
    </FieldDefinitionFormRow>
  );
}

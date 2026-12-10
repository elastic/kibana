/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';

import type { FieldDefinition } from '../csv_tsv_field_definitions';
import { FieldDefinitionComboBoxRow } from './field_definition_combo_box_row';

/** Combo box row for a string field definition that only accepts the definition's options. */
export function FieldDefinitionStringSelectRow({ definition }: { definition: FieldDefinition }) {
  const { id, valueType, defaultValue, options } = definition;
  const isOptionValue = useCallback(
    (candidate: string): candidate is string =>
      (options ?? []).some(({ value }) => value === candidate),
    [options]
  );
  if (valueType !== 'string') {
    throw new Error(`field definition ${id} is not a string field`);
  }

  return (
    <FieldDefinitionComboBoxRow
      definition={definition}
      defaultValue={defaultValue}
      isValue={isOptionValue}
    />
  );
}

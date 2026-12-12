/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { FieldDefinition } from '../csv_tsv_field_definitions';
import { FieldDefinitionBooleanRow } from './field_definition_boolean_row';
import { FieldDefinitionNumberRow } from './field_definition_number_row';
import { FieldDefinitionStringComboBoxRow } from './field_definition_string_combo_box_row';
import { FieldDefinitionStringListRow } from './field_definition_string_list_row';
import { FieldDefinitionStringRow } from './field_definition_string_row';
import { FieldDefinitionStringSelectRow } from './field_definition_string_select_row';

/**
 * Form row for a field definition, chosen by its value type. String definitions with options get
 * a combo box that also accepts custom values unless they are restricted to their options.
 */
export function FieldDefinitionRow({ definition }: { definition: FieldDefinition }) {
  const { valueType, options, restrictToOptions } = definition;
  switch (valueType) {
    case 'string':
      if (options && restrictToOptions) {
        return <FieldDefinitionStringSelectRow definition={definition} />;
      }
      return options ? (
        <FieldDefinitionStringComboBoxRow definition={definition} />
      ) : (
        <FieldDefinitionStringRow definition={definition} />
      );
    case 'boolean':
      return <FieldDefinitionBooleanRow definition={definition} />;
    case 'number':
      return <FieldDefinitionNumberRow definition={definition} />;
    case 'stringList':
      return <FieldDefinitionStringListRow definition={definition} />;
  }
}

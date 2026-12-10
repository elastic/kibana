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
import { FieldDefinitionStringRow } from './field_definition_string_row';
import { FieldDefinitionStringSelectRow } from './field_definition_string_select_row';

/**
 * Renders a form row for each CSV/TSV field definition, chosen by its value type. String
 * definitions with options get a combo box that also accepts custom values unless they are
 * restricted to their options.
 */
export function FieldDefinitions({ definitions }: { definitions: ReadonlyArray<FieldDefinition> }) {
  return (
    <>
      {definitions.map((definition) => {
        const { id, valueType, options, restrictToOptions } = definition;
        switch (valueType) {
          case 'string':
            if (options && restrictToOptions) {
              return <FieldDefinitionStringSelectRow key={id} definition={definition} />;
            }
            return options ? (
              <FieldDefinitionStringComboBoxRow key={id} definition={definition} />
            ) : (
              <FieldDefinitionStringRow key={id} definition={definition} />
            );
          case 'boolean':
            return <FieldDefinitionBooleanRow key={id} definition={definition} />;
          case 'number':
            return <FieldDefinitionNumberRow key={id} definition={definition} />;
        }
      })}
    </>
  );
}

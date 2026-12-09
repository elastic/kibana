/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { FieldDefinition } from '../csv_tsv_field_definitions';
import { FieldDefinitionBooleanRow } from './field_definition_boolean_row';
import { FieldDefinitionStringRow } from './field_definition_string_row';

/** Renders a form row for each `csv_tsv_fields.json` definition, chosen by its value type. */
export function FieldDefinitions({ definitions }: { definitions: ReadonlyArray<FieldDefinition> }) {
  return (
    <>
      {definitions.map((definition) => {
        const { id, valueType } = definition;
        switch (valueType) {
          case 'string':
            return <FieldDefinitionStringRow key={id} definition={definition} />;
          case 'boolean':
            return <FieldDefinitionBooleanRow key={id} definition={definition} />;
          case 'number':
            throw new Error(`CSV/TSV field definition ${id} has no number row component`);
        }
      })}
    </>
  );
}

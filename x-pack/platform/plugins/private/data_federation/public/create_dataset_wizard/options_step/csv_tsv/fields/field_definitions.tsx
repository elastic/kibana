/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { FieldDefinition } from '../csv_tsv_field_definitions';
import { ConditionalFieldDefinitionRow } from './conditional_field_definition_row';
import { FieldDefinitionRow } from './field_definition_row';

/** Renders a form row for each field definition, omitting those whose `visibleWhen` condition fails. */
export function FieldDefinitions({ definitions }: { definitions: ReadonlyArray<FieldDefinition> }) {
  return (
    <>
      {definitions.map((definition) =>
        definition.visibleWhen ? (
          <ConditionalFieldDefinitionRow
            key={definition.id}
            definition={definition}
            visibleWhen={definition.visibleWhen}
          />
        ) : (
          <FieldDefinitionRow key={definition.id} definition={definition} />
        )
      )}
    </>
  );
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useWatch } from 'react-hook-form';

import {
  getFieldValueFormName,
  type CreateDatasetFormValues,
} from '../../../create_dataset_form_state';
import type { FieldDefinition, FieldVisibilityCondition } from '../csv_tsv_field_definitions';
import { FieldDefinitionRow } from './field_definition_row';

/** Form row for a field definition that is shown only while its `visibleWhen` condition holds. */
export function ConditionalFieldDefinitionRow({
  definition,
  visibleWhen: { field, equals },
}: {
  definition: FieldDefinition;
  visibleWhen: FieldVisibilityCondition;
}) {
  const value = useWatch<CreateDatasetFormValues, `settings.fieldValues.${string}`>({
    name: getFieldValueFormName(field),
  });
  return value === equals ? <FieldDefinitionRow definition={definition} /> : null;
}

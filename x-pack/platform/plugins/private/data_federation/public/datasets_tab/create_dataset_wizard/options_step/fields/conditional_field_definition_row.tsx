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
  isVisibilityConditionMet,
  type CreateDatasetFormValues,
} from '../../create_dataset_form_state';
import type { FieldVisibilityCondition } from '../../types';
import type { DatasetField } from '../dataset_field';
import { FieldDefinitionRow } from './field_definition_row';

/** Form row for a field definition that is shown only while its `visibleWhen` condition holds. */
export function ConditionalFieldDefinitionRow({
  definition,
  visibleWhen,
}: {
  definition: DatasetField;
  visibleWhen: FieldVisibilityCondition;
}) {
  const value = useWatch<CreateDatasetFormValues, `settings.fieldValues.${string}`>({
    name: getFieldValueFormName(visibleWhen.field),
  });
  return isVisibilityConditionMet(visibleWhen, value) ? (
    <FieldDefinitionRow definition={definition} />
  ) : null;
}

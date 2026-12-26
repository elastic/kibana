/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Control } from 'react-hook-form';
import { useWatch } from 'react-hook-form';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import type { DataFederationKibanaServices } from '../../../types';
import type { CreateDatasetFormValues, DatasetFormatFormValue } from '../create_dataset_form_state';
import type { FieldSet } from '../types';
import { FieldDefinitions } from './fields/field_definitions';

const FIELD_SET_TEST_SUBJ: Readonly<Record<FieldSet, string>> = {
  common: 'createDatasetCommonSettings',
  advanced: 'createDatasetAdvancedSettings',
};

/** The fields of the given field set for the chosen format, followed by those every format shares. */
export function FieldGroup({
  control,
  fieldSet,
}: {
  control: Control<CreateDatasetFormValues>;
  fieldSet: FieldSet;
}) {
  const {
    services: { datasetFieldsService },
  } = useKibana<DataFederationKibanaServices>();
  const format: DatasetFormatFormValue = useWatch({ control, name: 'settings.format' });
  const fieldDefinitions = datasetFieldsService
    .getFieldDefinitions(format)
    .filter((definition) => definition.displayed && definition.fieldSet === fieldSet);

  return (
    <div data-test-subj={FIELD_SET_TEST_SUBJ[fieldSet]}>
      <FieldDefinitions definitions={fieldDefinitions} />
    </div>
  );
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { getFormatFieldDefinitions } from '../csv_tsv/csv_tsv_field_definitions';
import { FieldDefinitions } from '../csv_tsv/fields/field_definitions';

const NDJSON_COMMON_FIELD_DEFINITIONS = getFormatFieldDefinitions('ndjson').filter(
  ({ fieldSet }) => fieldSet === 'common'
);

export function NdjsonCommonSettings() {
  return (
    <div data-test-subj="createDatasetNdjsonCommonSettings">
      <FieldDefinitions definitions={NDJSON_COMMON_FIELD_DEFINITIONS} />
    </div>
  );
}

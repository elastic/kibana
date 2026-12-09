/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewSpec } from '@kbn/data-views-types';
import { AS_CODE_DATA_VIEW_SPEC_TYPE } from '@kbn/as-code-data-views-schema';
import { Sha256 } from '@kbn/crypto-browser';
import { stableStringify } from '@kbn/std';
import { every, isEmpty, isUndefined, mapValues, omit, omitBy } from 'lodash';
import { fromStoredFields, fromStoredScriptedFields } from './from_stored_fields';

/** Generates a stable ID from a classic inline Data View definition without modifying it. */
export const getInlineDataViewId = (dataView: DataViewSpec): string => {
  if (!dataView.title) {
    throw new Error('Cannot derive an inline Data View ID without `title`');
  }

  // Popularity is usage metadata that minimal specs strip, so it is not part of the identity.
  const fieldSettings = omitBy(
    fromStoredFields(dataView.runtimeFieldMap, dataView.fieldFormats, dataView.fieldAttrs),
    (settings) => every(settings, isUndefined)
  );
  const scriptedFields = mapValues(
    fromStoredScriptedFields(dataView.fields, dataView.fieldFormats, dataView.fieldAttrs),
    (field) => omit(field, 'popularity')
  );
  const canonicalSpec = {
    type: AS_CODE_DATA_VIEW_SPEC_TYPE,
    // Match the defaults applied by the Data View service and toMinimalSpec().
    name: dataView.name || dataView.title,
    allow_hidden_indices: dataView.allowHidden ?? false,
    index_pattern: dataView.title,
    time_field: dataView.timeFieldName,
    ...omitBy(
      {
        field_settings: fieldSettings,
        field_filters: dataView.sourceFilters?.map(({ value }) => value).sort(),
        scripted_fields: scriptedFields,
      },
      isEmpty
    ),
  };

  // Changing this canonical representation can orphan filters saved with an earlier ID.
  return `inline-${new Sha256().update(stableStringify(canonicalSpec)).digest('hex')}`;
};

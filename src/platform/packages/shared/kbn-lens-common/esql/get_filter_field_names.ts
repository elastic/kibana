/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getFilterField, isCombinedFilter, type Filter } from '@kbn/es-query';

/**
 * Returns the fields a filter pill references, including the ones inside a combined filter.
 * A query string pill has no field of its own: its fields are in the query text.
 */
export const getFilterFieldNames = (filter: Filter): string[] => {
  if (isCombinedFilter(filter)) {
    return filter.meta.params.flatMap(getFilterFieldNames);
  }
  const field = getFilterField(filter) ?? filter.meta?.key;
  return field ? [field] : [];
};

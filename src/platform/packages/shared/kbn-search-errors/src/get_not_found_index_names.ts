/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IEsError } from './types';

// Elasticsearch's IndexNameExpressionResolver uses this id when a search targets every index and
// none exist. Taken from its source, not from an observed response.
const ALL_INDICES = '_all';

/** Returns the data sources an "index_not_found_exception" names in "resource.id", or an empty list for any other error. */
export const getNotFoundIndexNames = (err: IEsError): readonly string[] => {
  const error = err.attributes?.error;
  if (error?.type !== 'index_not_found_exception') return [];

  // A string for one missing source, an array for several.
  const resourceId: unknown = error['resource.id'];
  const ids = Array.isArray(resourceId) ? resourceId : [resourceId];
  const names = ids.filter(
    (id): id is string => typeof id === 'string' && id !== '' && id !== ALL_INDICES
  );
  return [...new Set(names)];
};

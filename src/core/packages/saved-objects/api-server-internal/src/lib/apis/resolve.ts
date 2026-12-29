/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  SavedObjectsResolveOptions,
  SavedObjectsResolveResponse,
} from '@kbn/core-saved-objects-api-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { ApiExecutionContext } from './types';
import type { RepositoryAuditScope } from './helpers';
import { internalBulkResolve } from './internals/internal_bulk_resolve';
import { incrementCounterInternal } from './internals/increment_counter_internal';

export interface PerformCreateParams<T = unknown> {
  type: string;
  id: string;
  options: SavedObjectsResolveOptions;
  /** The audit scope of the call, which holds the extensions' events. */
  auditScope: RepositoryAuditScope;
}

export const performResolve = async <T>(
  { type, id, options, auditScope }: PerformCreateParams<T>,
  apiExecutionContext: ApiExecutionContext
): Promise<SavedObjectsResolveResponse<T>> => {
  const { common: commonHelper } = apiExecutionContext.helpers;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);
  const { resolved_objects: bulkResults } = await internalBulkResolve<T>(
    {
      objects: [{ type, id }],
      options: { ...options, namespace },
      auditScope,
      incrementCounterInternal: (t, i, counterFields, opts = {}) =>
        incrementCounterInternal(
          { type: t, id: i, counterFields, options: opts },
          apiExecutionContext
        ),
    },
    apiExecutionContext
  );

  const [result] = bulkResults;
  if (SavedObjectsErrorHelpers.isBulkResolveError(result)) {
    throw result.error;
  }
  return result;
};

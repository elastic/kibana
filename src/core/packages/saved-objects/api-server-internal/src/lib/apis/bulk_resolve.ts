/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  type BulkResolveError,
  errorContent,
  SavedObjectsErrorHelpers,
} from '@kbn/core-saved-objects-server';
import type {
  SavedObjectsBulkResolveObject,
  SavedObjectsBulkResolveResponse,
  SavedObjectsResolveOptions,
  SavedObjectsResolveResponse,
} from '@kbn/core-saved-objects-api-server';
import type { ApiExecutionContext } from './types';
import type { RepositoryAuditScope } from './helpers';
import { internalBulkResolve } from './internals/internal_bulk_resolve';
import { incrementCounterInternal } from './internals/increment_counter_internal';

export interface PerformCreateParams<T = unknown> {
  objects: SavedObjectsBulkResolveObject[];
  options: SavedObjectsResolveOptions;
  /** The audit scope of the call, which holds the extensions' events. */
  auditScope: RepositoryAuditScope;
}

export const performBulkResolve = async <T>(
  { objects, options, auditScope }: PerformCreateParams<T>,
  apiExecutionContext: ApiExecutionContext
): Promise<SavedObjectsBulkResolveResponse<T>> => {
  const { common: commonHelper } = apiExecutionContext.helpers;
  const namespace = commonHelper.getCurrentNamespace(options.namespace);

  const { resolved_objects: bulkResults } = await internalBulkResolve<T>(
    {
      objects,
      options: { ...options, namespace },
      auditScope,
      incrementCounterInternal: (type, id, counterFields, opts = {}) =>
        incrementCounterInternal({ type, id, counterFields, options: opts }, apiExecutionContext),
    },
    apiExecutionContext
  );

  const resolvedObjects = bulkResults.map<SavedObjectsResolveResponse<T>>((result) => {
    // extract payloads from saved object errors
    if (SavedObjectsErrorHelpers.isBulkResolveError(result)) {
      const errorResult = result as BulkResolveError;
      const { type, id, error } = errorResult;
      return {
        saved_object: { type, id, error: errorContent(error) },
        outcome: 'exactMatch',
      };
    }
    return result;
  });
  return { resolved_objects: resolvedObjects };
};

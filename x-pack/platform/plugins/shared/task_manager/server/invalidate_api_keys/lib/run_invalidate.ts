/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';
import type { ApiKeyToInvalidate } from '../../saved_objects/schemas/api_key_to_invalidate';
import { getFindFilter } from './get_find_filter';
import { getApiKeyIdsToInvalidate } from './get_api_key_ids_to_invalidate';
import { PAGE_SIZE } from './constants';
import { invalidateApiKeysAndDeletePendingApiKeySavedObject } from './invalidate_api_keys_and_delete_so';
import type { ApiKeyInvalidationFn, UiamApiKeyInvalidationFn } from '../invalidate_api_keys_task';

export interface SavedObjectTypesToQuery {
  type: string;
  apiKeyAttributePath: string;
}

interface RunInvalidateOpts {
  encryptedSavedObjectsClient?: EncryptedSavedObjectsClient;
  invalidateApiKeyFn?: ApiKeyInvalidationFn;
  invalidateUiamApiKeyFn?: UiamApiKeyInvalidationFn;
  logger: Logger;
  missingApiKeyRetries?: Record<string, number>;
  removalDelay: string;
  savedObjectsClient: SavedObjectsClientContract;
  savedObjectType: string;
  savedObjectTypesToQuery: SavedObjectTypesToQuery[];
}

export interface RunInvalidateResult {
  totalInvalidated: number;
  missingApiKeyRetries: Record<string, number>;
}

export async function runInvalidate(opts: RunInvalidateOpts): Promise<RunInvalidateResult> {
  const {
    encryptedSavedObjectsClient,
    invalidateApiKeyFn,
    invalidateUiamApiKeyFn,
    logger,
    removalDelay,
    savedObjectsClient,
    savedObjectType,
  } = opts;

  let missingApiKeyRetries = opts.missingApiKeyRetries ?? {};
  let totalInvalidated = 0;

  // Reads every pending invalidation once per run. One that is left in place, because its key is
  // still in use or could not be invalidated, is neither read again nor added to the search
  // filter, so any number of them can be passed over to reach the ones after them.
  const finder = savedObjectsClient.createPointInTimeFinder<ApiKeyToInvalidate>({
    type: savedObjectType,
    filter: getFindFilter({ removalDelay, savedObjectType }),
    sortField: 'createdAt',
    sortOrder: 'asc',
    perPage: PAGE_SIZE,
  });

  try {
    for await (const apiKeysToInvalidate of finder.find()) {
      const { apiKeyIdsToInvalidate, uiamApiKeysToInvalidate } = await getApiKeyIdsToInvalidate({
        apiKeySOsPendingInvalidation: apiKeysToInvalidate,
        encryptedSavedObjectsClient,
        savedObjectsClient,
        savedObjectType,
        savedObjectTypesToQuery: opts.savedObjectTypesToQuery,
      });

      const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
        apiKeyIdsToInvalidate,
        uiamApiKeysToInvalidate,
        invalidateApiKeyFn,
        invalidateUiamApiKeyFn,
        logger,
        missingApiKeyRetries,
        savedObjectsClient,
        savedObjectType,
      });
      totalInvalidated += result.totalInvalidated;
      missingApiKeyRetries = result.missingApiKeyRetries;
    }
  } finally {
    await finder.close();
  }

  return { totalInvalidated, missingApiKeyRetries };
}

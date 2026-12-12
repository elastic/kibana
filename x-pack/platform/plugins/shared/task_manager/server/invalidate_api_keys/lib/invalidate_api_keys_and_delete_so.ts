/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { isExpiredApiKey, isMissingApiKey, isRevokedApiKey } from '@kbn/core-security-server';
import type { ApiKeyIdAndSOId, UiamApiKeyAndSOId } from './get_api_key_ids_to_invalidate';
import type { InvalidateAPIKeyResult } from './invalidate_api_keys';
import { invalidateAPIKeys, invalidateUiamAPIKeys } from './invalidate_api_keys';
import type { ApiKeyInvalidationFn, UiamApiKeyInvalidationFn } from '../invalidate_api_keys_task';
import { UIAM_LOGS_INVALIDATE_TAGS } from '../../constants';
import { isUsableUiamApiKey } from '../../lib/api_key_utils';

const MAX_MISSING_KEY_RETRIES = 5;

interface InvalidateApiKeysAndDeleteSO {
  apiKeyIdsToInvalidate: ApiKeyIdAndSOId[];
  uiamApiKeysToInvalidate?: UiamApiKeyAndSOId[];
  invalidateApiKeyFn?: ApiKeyInvalidationFn;
  invalidateUiamApiKeyFn?: UiamApiKeyInvalidationFn;
  logger: Logger;
  missingApiKeyRetries: Record<string, number>;
  savedObjectsClient: SavedObjectsClientContract;
  savedObjectType: string;
}

export interface InvalidateApiKeysResult {
  totalInvalidated: number;
  missingApiKeyRetries: Record<string, number>;
}

export async function invalidateApiKeysAndDeletePendingApiKeySavedObject({
  apiKeyIdsToInvalidate,
  uiamApiKeysToInvalidate,
  invalidateApiKeyFn,
  invalidateUiamApiKeyFn,
  logger,
  missingApiKeyRetries: inputRetries,
  savedObjectsClient,
  savedObjectType,
}: InvalidateApiKeysAndDeleteSO): Promise<InvalidateApiKeysResult> {
  let totalInvalidated = 0;
  const missingApiKeyRetries = { ...inputRetries };

  // ES APIKey invalidation
  if (apiKeyIdsToInvalidate.length > 0) {
    const ids = apiKeyIdsToInvalidate.map(({ apiKeyId }) => apiKeyId);
    const response = await invalidateAPIKeys({ ids }, invalidateApiKeyFn);
    if (response.apiKeysEnabled === true && response.result.error_count > 0) {
      logger.error(`Failed to invalidate API Keys [count="${ids.length}"]`);
    } else {
      await Promise.all(
        apiKeyIdsToInvalidate.map(async ({ id }) => {
          try {
            await savedObjectsClient.delete(savedObjectType, id);
            totalInvalidated++;
          } catch (err) {
            logger.error(`Failed to delete invalidated API key. Error: ${err.message}`);
          }
        })
      );
    }
  }

  // UIAM APIKey invalidation
  if (uiamApiKeysToInvalidate && uiamApiKeysToInvalidate.length > 0) {
    const deletePendingInvalidation = async (id: string): Promise<boolean> => {
      try {
        await savedObjectsClient.delete(savedObjectType, id);
        delete missingApiKeyRetries[id];
        return true;
      } catch (err) {
        logger.error(`Failed to delete invalidated UIAM API key. Error: ${err.message}`, {
          tags: UIAM_LOGS_INVALIDATE_TAGS,
        });
        return false;
      }
    };

    for (const { uiamApiKey, apiKeyId, id } of uiamApiKeysToInvalidate) {
      // UIAM revokes a key only for a request authenticated with that key, so a stored value that
      // is not a UIAM credential can never be revoked. Retrying it would fail on every run.
      if (!isUsableUiamApiKey(uiamApiKey)) {
        logger.error(
          `UIAM APIKey "${apiKeyId}" cannot be invalidated because its stored value is not a UIAM credential, removing pending invalidation "${id}".`,
          { tags: UIAM_LOGS_INVALIDATE_TAGS }
        );
        await deletePendingInvalidation(id);
        continue;
      }

      let response: InvalidateAPIKeyResult;
      try {
        response = await invalidateUiamAPIKeys({ uiamApiKey, apiKeyId }, invalidateUiamApiKeyFn);
      } catch (err) {
        // One key that cannot be invalidated must not stop the keys after it.
        logger.error(`Failed to invalidate UIAM APIKey "${apiKeyId}": ${err.message}`, {
          tags: UIAM_LOGS_INVALIDATE_TAGS,
        });
        continue;
      }

      if (response.apiKeysEnabled === true && response.result.error_count > 0) {
        if (isRevokedApiKey(response.result)) {
          logger.warn(
            `UIAM APIKey is already revoked, removing pending invalidation. ` +
              `Error: ${response.result.error_details?.map((d) => d.reason).join('; ')}`,
            { tags: UIAM_LOGS_INVALIDATE_TAGS }
          );
        } else if (isExpiredApiKey(response.result)) {
          // UIAM only lets a key revoke itself, and an expired key can no longer authenticate.
          logger.warn(
            `UIAM APIKey has expired, removing pending invalidation. ` +
              `Error: ${response.result.error_details?.map((d) => d.reason).join('; ')}`,
            { tags: UIAM_LOGS_INVALIDATE_TAGS }
          );
        } else if (isMissingApiKey(response.result)) {
          const retryCount = (missingApiKeyRetries[id] ?? 0) + 1;
          missingApiKeyRetries[id] = retryCount;
          if (retryCount < MAX_MISSING_KEY_RETRIES) {
            logger.warn(
              `UIAM APIKey not found, will retry (${retryCount}/${MAX_MISSING_KEY_RETRIES}). ` +
                `Error: ${response.result.error_details?.map((d) => d.reason).join('; ')}`,
              { tags: UIAM_LOGS_INVALIDATE_TAGS }
            );
            continue;
          }
          logger.warn(
            `UIAM APIKey not found after ${MAX_MISSING_KEY_RETRIES} attempts, removing pending invalidation. ` +
              `Error: ${response.result.error_details?.map((d) => d.reason).join('; ')}`,
            { tags: UIAM_LOGS_INVALIDATE_TAGS }
          );
        } else {
          logger.error(
            `Failed to invalidate UIAM APIKey: ${response.result.error_details
              ?.map((d) => d.reason)
              .join('; ')}`,
            { tags: UIAM_LOGS_INVALIDATE_TAGS }
          );
          continue;
        }
      }

      if (await deletePendingInvalidation(id)) {
        totalInvalidated++;
      }
    }
  }

  logger.debug(`Total invalidated API keys "${totalInvalidated}"`);
  return { totalInvalidated, missingApiKeyRetries };
}

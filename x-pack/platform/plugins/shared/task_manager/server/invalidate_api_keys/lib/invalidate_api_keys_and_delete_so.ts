/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { isExpiredApiKey, isMissingApiKey, isRevokedApiKey } from '@kbn/core-security-server';
import type { ApiKeyIdAndSOId, UiamApiKeyAndSOId } from './get_api_key_ids_to_invalidate';
import { invalidateAPIKeys, invalidateUiamAPIKeys } from './invalidate_api_keys';
import type { ApiKeyInvalidationFn, UiamApiKeyInvalidationFn } from '../invalidate_api_keys_task';
import { UIAM_LOGS_INVALIDATE_TAGS } from '../../constants';
import { getUiamApiKeySecret } from '../../lib/api_key_utils';

const MAX_MISSING_KEY_RETRIES = 5;

interface InvalidateApiKeysAndDeleteSO {
  apiKeyIdsToInvalidate: ApiKeyIdAndSOId[];
  uiamApiKeysToInvalidate?: UiamApiKeyAndSOId[];
  invalidateApiKeyFn?: ApiKeyInvalidationFn;
  invalidateUiamApiKeyFn?: UiamApiKeyInvalidationFn;
  logger: Logger;
  missingApiKeyRetries: Record<string, number>;
  /**
   * Ids of the UIAM keys revoked so far in this run. Updated in place, so that a caller paging
   * through pending objects can pass the same set to every call.
   */
  revokedUiamApiKeyIds?: Set<string>;
  savedObjectsClient: SavedObjectsClientContract;
  savedObjectType: string;
}

export interface InvalidateApiKeysResult {
  totalInvalidated: number;
  missingApiKeyRetries: Record<string, number>;
}

interface UiamApiKeyGroup {
  apiKeyId: string;
  uiamApiKey: string;
  soIds: string[];
}

// Tasks of one type share a key, so many pending objects can hold the same one. Objects are grouped
// only when they hold the same credential: one that cannot authenticate must not stand in for
// another that can.
const groupUiamApiKeys = (uiamApiKeys: UiamApiKeyAndSOId[]): UiamApiKeyGroup[] => {
  const groups = new Map<string, UiamApiKeyGroup>();
  for (const { id, apiKeyId, uiamApiKey } of uiamApiKeys) {
    const groupKey = JSON.stringify([apiKeyId, getUiamApiKeySecret(uiamApiKey)]);
    const group = groups.get(groupKey);
    if (group) {
      group.soIds.push(id);
    } else {
      groups.set(groupKey, { apiKeyId, uiamApiKey, soIds: [id] });
    }
  }
  return [...groups.values()];
};

export async function invalidateApiKeysAndDeletePendingApiKeySavedObject({
  apiKeyIdsToInvalidate,
  uiamApiKeysToInvalidate,
  invalidateApiKeyFn,
  invalidateUiamApiKeyFn,
  logger,
  missingApiKeyRetries: inputRetries,
  revokedUiamApiKeyIds = new Set<string>(),
  savedObjectsClient,
  savedObjectType,
}: InvalidateApiKeysAndDeleteSO): Promise<InvalidateApiKeysResult> {
  let totalInvalidated = 0;
  const missingApiKeyRetries = { ...inputRetries };

  const deletePendingUiamApiKeys = async (soIds: string[]) => {
    await Promise.all(
      soIds.map(async (id) => {
        try {
          await savedObjectsClient.delete(savedObjectType, id);
          delete missingApiKeyRetries[id];
          totalInvalidated++;
        } catch (err) {
          logger.error(`Failed to delete invalidated UIAM API key. Error: ${err.message}`, {
            tags: UIAM_LOGS_INVALIDATE_TAGS,
          });
        }
      })
    );
  };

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
    for (const { uiamApiKey, apiKeyId, soIds } of groupUiamApiKeys(uiamApiKeysToInvalidate)) {
      // UIAM only lets a key revoke itself, so a second call for a revoked key cannot authenticate.
      if (!revokedUiamApiKeyIds.has(apiKeyId)) {
        const response = await invalidateUiamAPIKeys(
          { uiamApiKey, apiKeyId },
          invalidateUiamApiKeyFn
        );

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
            // Not a final answer for the key, so each pending object keeps its own retry count.
            const soIdsOutOfRetries: string[] = [];
            for (const id of soIds) {
              const retryCount = (missingApiKeyRetries[id] ?? 0) + 1;
              missingApiKeyRetries[id] = retryCount;
              if (retryCount < MAX_MISSING_KEY_RETRIES) {
                logger.warn(
                  `UIAM APIKey not found, will retry (${retryCount}/${MAX_MISSING_KEY_RETRIES}). ` +
                    `Error: ${response.result.error_details?.map((d) => d.reason).join('; ')}`,
                  { tags: UIAM_LOGS_INVALIDATE_TAGS }
                );
              } else {
                logger.warn(
                  `UIAM APIKey not found after ${MAX_MISSING_KEY_RETRIES} attempts, removing pending invalidation. ` +
                    `Error: ${response.result.error_details?.map((d) => d.reason).join('; ')}`,
                  { tags: UIAM_LOGS_INVALIDATE_TAGS }
                );
                soIdsOutOfRetries.push(id);
              }
            }
            await deletePendingUiamApiKeys(soIdsOutOfRetries);
            continue;
          } else {
            logger.error(
              `Failed to invalidate UIAM APIKey: ${response.result.error_details
                ?.map((d) => d.reason)
                .join('; ')}`,
              { tags: UIAM_LOGS_INVALIDATE_TAGS }
            );
            continue;
          }
        } else if (response.apiKeysEnabled === true) {
          // Only a successful call settles the key. An already revoked or expired answer is about
          // the credential that was presented, and another object may hold one that still works.
          revokedUiamApiKeyIds.add(apiKeyId);
        }
      }

      await deletePendingUiamApiKeys(soIds);
    }
  }

  logger.debug(`Total invalidated API keys "${totalInvalidated}"`);
  return { totalInvalidated, missingApiKeyRetries };
}

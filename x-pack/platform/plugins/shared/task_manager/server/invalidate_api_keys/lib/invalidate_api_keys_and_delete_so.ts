/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isExpiredApiKey, isMissingApiKey, isRevokedApiKey } from '@kbn/core-security-server';
import { withTimeout } from '@kbn/std';
import type { ApiKeyIdAndSOId, UiamApiKeyAndSOId } from './get_api_key_ids_to_invalidate';
import type { InvalidateAPIKeyResult } from './invalidate_api_keys';
import { invalidateAPIKeys, invalidateUiamAPIKeys } from './invalidate_api_keys';
import type { ApiKeyInvalidationFn, UiamApiKeyInvalidationFn } from '../invalidate_api_keys_task';
import { UIAM_LOGS_INVALIDATE_TAGS } from '../../constants';
import { getUiamApiKeySecret, isUsableUiamApiKey } from '../../lib/api_key_utils';

const MAX_MISSING_KEY_RETRIES = 5;
// A key that UIAM rejects with an error that is not handled here is logged as an error on this
// many runs, about an hour at the default interval, and as a warning on the runs after them.
const FAILED_INVALIDATION_RUNS_LOGGED_AS_ERROR = 12;

// The request to UIAM has no timeout of its own, and one that hangs would keep the run past the
// timeout of its task. It is no longer waited for after this long. If it still revokes the key,
// the next run finds the key revoked and removes its pending invalidation.
const UIAM_INVALIDATION_TIMEOUT_MS = 30 * 1000;

// The runs on which a key failed are counted apart from the ones on which it was missing, so
// that they do not use up the retries of a missing key. Both are kept in `missingApiKeyRetries`,
// under the id of the pending invalidation and under this key, which needs no new task state.
const failedRetriesKey = (id: string) => `failed:${id}`;

interface InvalidateApiKeysAndDeleteSO {
  apiKeyIdsToInvalidate: ApiKeyIdAndSOId[];
  uiamApiKeysToInvalidate?: UiamApiKeyAndSOId[];
  // The time, in milliseconds since the epoch, after which no UIAM key is invalidated.
  deadline?: number;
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
  deadline,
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
    const forgetRetries = (id: string) => {
      delete missingApiKeyRetries[id];
      delete missingApiKeyRetries[failedRetriesKey(id)];
    };

    const deletePendingInvalidation = async (id: string): Promise<boolean> => {
      try {
        await savedObjectsClient.delete(savedObjectType, id);
        forgetRetries(id);
        return true;
      } catch (err) {
        // One that is already gone is not read again, so no later run would forget its retries.
        if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
          forgetRetries(id);
        }
        logger.error(`Failed to delete invalidated UIAM API key. Error: ${err.message}`, {
          tags: UIAM_LOGS_INVALIDATE_TAGS,
        });
        return false;
      }
    };

    const deletePendingInvalidations = async (ids: string[]) => {
      const deleted = await Promise.all(ids.map((id) => deletePendingInvalidation(id)));
      totalInvalidated += deleted.filter(Boolean).length;
    };

    // Leaves a key for the next run when UIAM gave no answer about it. These runs are not counted,
    // so an outage is logged as an error for as long as it lasts.
    const retryUnansweredInvalidation = ({
      apiKeyId,
      reason,
    }: {
      apiKeyId: string;
      reason?: string;
    }) => {
      logger.error(`Failed to invalidate UIAM APIKey "${apiKeyId}", will retry: ${reason}`, {
        tags: UIAM_LOGS_INVALIDATE_TAGS,
      });
    };

    // Leaves a key that UIAM rejected for the next run, however often it has failed. UIAM has not
    // confirmed that the key is unusable, and the key does not expire by default, so removing it
    // from the queue could leave it valid for good. The runs are counted only to stop logging it
    // as an error on every one of them.
    const retryRejectedInvalidation = ({
      apiKeyId,
      id,
      reason,
    }: {
      apiKeyId: string;
      id: string;
      reason?: string;
    }) => {
      const failedRuns = missingApiKeyRetries[failedRetriesKey(id)] ?? 0;
      if (failedRuns < FAILED_INVALIDATION_RUNS_LOGGED_AS_ERROR) {
        missingApiKeyRetries[failedRetriesKey(id)] = failedRuns + 1;
        logger.error(
          `Failed to invalidate UIAM APIKey "${apiKeyId}", will retry (failed runs: ${
            failedRuns + 1
          }): ${reason}`,
          { tags: UIAM_LOGS_INVALIDATE_TAGS }
        );
        return;
      }
      logger.warn(
        `Failed to invalidate UIAM APIKey "${apiKeyId}" on more than ${FAILED_INVALIDATION_RUNS_LOGGED_AS_ERROR} runs, pending invalidation "${id}" is kept and retried: ${reason}`,
        { tags: UIAM_LOGS_INVALIDATE_TAGS }
      );
    };

    let pendingInvalidationsReached = 0;
    for (const { uiamApiKey, apiKeyId, soIds } of groupUiamApiKeys(uiamApiKeysToInvalidate)) {
      if (deadline !== undefined && Date.now() >= deadline) {
        logger.warn(
          `Stopped invalidating UIAM API keys because the run is out of time: ${
            uiamApiKeysToInvalidate.length - pendingInvalidationsReached
          } of ${uiamApiKeysToInvalidate.length} wait for the next run`,
          { tags: UIAM_LOGS_INVALIDATE_TAGS }
        );
        break;
      }
      pendingInvalidationsReached += soIds.length;

      // UIAM revokes a key only for a request authenticated with that key, so a stored value that
      // is not a UIAM credential can never be revoked. Retrying it would fail on every run.
      if (!isUsableUiamApiKey(uiamApiKey)) {
        for (const id of soIds) {
          logger.error(
            `UIAM APIKey "${apiKeyId}" cannot be invalidated because its stored value is not a UIAM credential, removing pending invalidation "${id}".`,
            { tags: UIAM_LOGS_INVALIDATE_TAGS }
          );
          await deletePendingInvalidation(id);
        }
        continue;
      }

      // UIAM only lets a key revoke itself, so a second call for a revoked key cannot authenticate.
      if (!revokedUiamApiKeyIds.has(apiKeyId)) {
        let response: InvalidateAPIKeyResult;
        try {
          const outcome = await withTimeout({
            promise: invalidateUiamAPIKeys({ uiamApiKey, apiKeyId }, invalidateUiamApiKeyFn),
            timeoutMs: UIAM_INVALIDATION_TIMEOUT_MS,
          });
          if (outcome.timedout) {
            retryUnansweredInvalidation({
              apiKeyId,
              reason: `no response from UIAM in ${UIAM_INVALIDATION_TIMEOUT_MS / 1000} seconds`,
            });
            continue;
          }
          response = outcome.value;
        } catch (err) {
          // One key that cannot be invalidated must not stop the keys after it. A failed request
          // to UIAM is returned as an error and not thrown, so what is thrown here is about this
          // key and is counted.
          for (const id of soIds) {
            retryRejectedInvalidation({ apiKeyId, id, reason: err.message });
          }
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
            await deletePendingInvalidations(soIdsOutOfRetries);
            continue;
          } else {
            const reason = response.result.error_details?.map((d) => d.reason).join('; ');
            // UIAM gives a code with every error it answers with. An error without one comes from
            // a request that did not reach UIAM or that it did not answer, as during an outage.
            if (response.result.error_details?.some((d) => d.code)) {
              for (const id of soIds) {
                retryRejectedInvalidation({ apiKeyId, id, reason });
              }
            } else {
              retryUnansweredInvalidation({ apiKeyId, reason });
            }
            continue;
          }
        } else if (response.apiKeysEnabled === true) {
          // Only a successful call settles the key. An already revoked or expired answer is about
          // the credential that was presented, and another object may hold one that still works.
          revokedUiamApiKeyIds.add(apiKeyId);
        }
      }

      await deletePendingInvalidations(soIds);
    }
  }

  logger.debug(`Total invalidated API keys "${totalInvalidated}"`);
  return { totalInvalidated, missingApiKeyRetries };
}

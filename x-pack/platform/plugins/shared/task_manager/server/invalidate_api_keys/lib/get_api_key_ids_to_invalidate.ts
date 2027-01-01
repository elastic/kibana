/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';
import type { AggregationsStringTermsBucketKeys } from '@elastic/elasticsearch/lib/api/types';
import { timePeriodBeforeDate } from '../../lib/intervals';
import type { ApiKeyToInvalidate } from '../../saved_objects/schemas/api_key_to_invalidate';
import type { SavedObjectTypesToQuery } from './run_invalidate';
import { queryForApiKeysInUse } from './query_for_api_keys_in_use';
import {
  collectApiKeyIdsProtectedByRunningTasks,
  getLiveRunStartedAtByTaskId,
} from './running_task_api_keys';

export interface ApiKeyIdAndSOId {
  id: string;
  apiKeyId: string;
}

export interface UiamApiKeyAndSOId {
  id: string;
  apiKeyId: string;
  uiamApiKey: string;
}

interface RunningTask {
  taskId: string;
  taskStartedAt: string;
}

interface GetApiKeyIdsToInvalidateOpts {
  apiKeySOsPendingInvalidation: { saved_objects: Array<SavedObject<ApiKeyToInvalidate>> };
  encryptedSavedObjectsClient?: EncryptedSavedObjectsClient;
  logger: Logger;
  removalDelay?: string;
  savedObjectsClient: SavedObjectsClientContract;
  savedObjectType: string;
  savedObjectTypesToQuery: SavedObjectTypesToQuery[];
}

interface GetApiKeysToInvalidateResult {
  apiKeyIdsToInvalidate: ApiKeyIdAndSOId[];
  uiamApiKeysToInvalidate?: UiamApiKeyAndSOId[];
  apiKeyIdsToExclude: ApiKeyIdAndSOId[];
}

export async function getApiKeyIdsToInvalidate({
  apiKeySOsPendingInvalidation,
  encryptedSavedObjectsClient,
  logger,
  removalDelay,
  savedObjectsClient,
  savedObjectType,
  savedObjectTypesToQuery,
}: GetApiKeyIdsToInvalidateOpts): Promise<GetApiKeysToInvalidateResult> {
  const apiKeyIds: ApiKeyIdAndSOId[] = [];
  const uiamApiKeys: UiamApiKeyAndSOId[] = [];
  const runningTasks = new Map<string, RunningTask>();

  const trackRunningTask = (soId: string, { taskId, taskStartedAt }: ApiKeyToInvalidate) => {
    if (taskId && taskStartedAt) {
      runningTasks.set(soId, { taskId, taskStartedAt });
    }
  };

  if (encryptedSavedObjectsClient) {
    // Decrypt the apiKeyId for each pending invalidation SO
    await Promise.all(
      apiKeySOsPendingInvalidation.saved_objects.map(async (apiKeyPendingInvalidationSO) => {
        let decryptedApiKeyPendingInvalidationObject: SavedObject<ApiKeyToInvalidate>;
        try {
          decryptedApiKeyPendingInvalidationObject =
            await encryptedSavedObjectsClient.getDecryptedAsInternalUser<ApiKeyToInvalidate>(
              savedObjectType,
              apiKeyPendingInvalidationSO.id
            );
        } catch (err) {
          // One that no longer exists was removed after it was read, and needs nothing more.
          if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
            return;
          }
          // It is read before it is decrypted, and a read fails with an error of the saved objects
          // client. That is not about this pending invalidation, so it fails the page instead of
          // being logged once for each one in it.
          if (SavedObjectsErrorHelpers.isSavedObjectsClientError(err)) {
            throw err;
          }
          // One that cannot be decrypted is left in place. Failing here would end the run on it
          // every time, before the other pending invalidations are reached.
          logger.error(
            `Failed to decrypt pending API key invalidation "${apiKeyPendingInvalidationSO.id}": ${err.message}`
          );
          return;
        }

        trackRunningTask(
          decryptedApiKeyPendingInvalidationObject.id,
          decryptedApiKeyPendingInvalidationObject.attributes
        );

        const { uiamApiKey, apiKeyId } = decryptedApiKeyPendingInvalidationObject.attributes;
        if (uiamApiKey) {
          uiamApiKeys.push({
            id: decryptedApiKeyPendingInvalidationObject.id,
            apiKeyId,
            uiamApiKey,
          });
        } else {
          apiKeyIds.push({
            id: decryptedApiKeyPendingInvalidationObject.id,
            apiKeyId,
          });
        }
      })
    );
  } else {
    // No decryption needed, return the apiKeyId as-is
    apiKeySOsPendingInvalidation.saved_objects.forEach((apiKeyPendingInvalidationSO) => {
      trackRunningTask(apiKeyPendingInvalidationSO.id, apiKeyPendingInvalidationSO.attributes);

      const { uiamApiKey, apiKeyId } = apiKeyPendingInvalidationSO.attributes;
      if (uiamApiKey) {
        uiamApiKeys.push({
          id: apiKeyPendingInvalidationSO.id,
          apiKeyId,
          uiamApiKey,
        });
      } else {
        apiKeyIds.push({
          id: apiKeyPendingInvalidationSO.id,
          apiKeyId,
        });
      }
    });
  }

  // Nothing is left to look up when none of the pending invalidations could be decrypted.
  if (apiKeyIds.length === 0 && uiamApiKeys.length === 0) {
    return { apiKeyIdsToInvalidate: [], apiKeyIdsToExclude: [] };
  }

  // Query saved objects index to see if any API keys are in use
  const apiKeyIdStrings = apiKeyIds.map(({ apiKeyId }) => apiKeyId);
  const uiamApiKeyIdStrings = uiamApiKeys.map(({ apiKeyId }) => apiKeyId);
  const allApiKeyIdStrings = apiKeyIdStrings.concat(uiamApiKeyIdStrings);

  let apiKeyIdsInUseBuckets: AggregationsStringTermsBucketKeys[] = [];

  for (const type of savedObjectTypesToQuery) {
    apiKeyIdsInUseBuckets = apiKeyIdsInUseBuckets.concat(
      await queryForApiKeysInUse({
        apiKeyIds: allApiKeyIdStrings,
        savedObjectTypeToQuery: type,
        savedObjectsClient,
      })
    );
  }

  const soIdsUsedByRunningTasks = await getSOIdsUsedByRunningTasks(
    runningTasks,
    savedObjectsClient
  );
  // A marker for this key can be a different object, including one newer than the removal delay.
  // Any marker still within the removal delay also protects the key from older stale markers.
  const gracePeriodCutoffMs = removalDelay
    ? timePeriodBeforeDate(new Date(), removalDelay).getTime()
    : undefined;
  const apiKeyIdsProtectedByLiveRuns = await collectApiKeyIdsProtectedByRunningTasks({
    apiKeyIds: allApiKeyIdStrings,
    gracePeriodCutoffMs,
    savedObjectsClient,
    savedObjectType,
  });
  // Keys are shared across tasks of the same type, so protect every pending SO with the same key.
  const apiKeyIdsUsedByRunningTasks = new Set([
    ...[...apiKeyIds, ...uiamApiKeys]
      .filter(({ id }) => soIdsUsedByRunningTasks.has(id))
      .map(({ apiKeyId }) => apiKeyId),
    ...apiKeyIdsProtectedByLiveRuns,
  ]);
  const isInUse = (apiKeyId: string) =>
    apiKeyIdsUsedByRunningTasks.has(apiKeyId) ||
    apiKeyIdsInUseBuckets.some((bucket) => bucket.key === apiKeyId);

  const apiKeyIdsToInvalidate: ApiKeyIdAndSOId[] = [];
  const uiamApiKeysToInvalidate: UiamApiKeyAndSOId[] = [];
  const apiKeyIdsToExclude: ApiKeyIdAndSOId[] = [];

  apiKeyIds.forEach(({ id, apiKeyId }) => {
    if (isInUse(apiKeyId)) {
      apiKeyIdsToExclude.push({ id, apiKeyId });
    } else {
      apiKeyIdsToInvalidate.push({ id, apiKeyId });
    }
  });

  uiamApiKeys.forEach(({ id, apiKeyId, uiamApiKey }) => {
    if (isInUse(apiKeyId)) {
      apiKeyIdsToExclude.push({ id, apiKeyId });
    } else {
      uiamApiKeysToInvalidate.push({ id, apiKeyId, uiamApiKey });
    }
  });

  return {
    apiKeyIdsToInvalidate,
    apiKeyIdsToExclude,
    ...(uiamApiKeysToInvalidate.length > 0 ? { uiamApiKeysToInvalidate } : {}),
  };
}

// Returns the ids of the pending invalidation SOs whose key was replaced during a task run that is
// still in progress. That run keeps using the replaced key until it finishes.
async function getSOIdsUsedByRunningTasks(
  runningTasksBySOId: Map<string, RunningTask>,
  savedObjectsClient: SavedObjectsClientContract
): Promise<Set<string>> {
  const soIds = new Set<string>();
  if (runningTasksBySOId.size === 0) {
    return soIds;
  }

  const startedAtByTaskId = await getLiveRunStartedAtByTaskId(
    [...runningTasksBySOId.values()].map((runningTask) => runningTask.taskId),
    savedObjectsClient
  );

  for (const [soId, { taskId, taskStartedAt }] of runningTasksBySOId) {
    const startedAt = startedAtByTaskId.get(taskId);
    if (startedAt && Date.parse(startedAt) === Date.parse(taskStartedAt)) {
      soIds.add(soId);
    }
  }
  return soIds;
}

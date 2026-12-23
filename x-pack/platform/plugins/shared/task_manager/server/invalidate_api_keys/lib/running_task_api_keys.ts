/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import type { ApiKeyToInvalidate } from '../../saved_objects/schemas/api_key_to_invalidate';
import { INVALIDATE_API_KEY_SO_NAME, TASK_SO_NAME } from '../../saved_objects';
import type { SerializedConcreteTaskInstance } from '../../task';
import { TaskStatus } from '../../task';
import { PAGE_SIZE } from './constants';

const BULK_GET_SIZE = 100;

interface RunningTaskMarker {
  apiKeyId: string;
  taskId: string;
  taskStartedAt: string;
}

/** Returns startedAt for each task that is still in the run a replaced key belongs to. */
export async function getLiveRunStartedAtByTaskId(
  taskIds: string[],
  savedObjectsClient: SavedObjectsClientContract
): Promise<Map<string, string>> {
  const startedAtByTaskId = new Map<string, string>();
  const uniqueTaskIds = [...new Set(taskIds)];
  if (uniqueTaskIds.length === 0) {
    return startedAtByTaskId;
  }

  const now = Date.now();
  for (let offset = 0; offset < uniqueTaskIds.length; offset += BULK_GET_SIZE) {
    const chunk = uniqueTaskIds.slice(offset, offset + BULK_GET_SIZE);
    const { saved_objects: tasks } = await savedObjectsClient.bulkGet<
      Pick<SerializedConcreteTaskInstance, 'status' | 'startedAt' | 'retryAt'>
    >(chunk.map((id) => ({ type: TASK_SO_NAME, id })));

    for (const task of tasks) {
      if (isSavedObjectErrorResult(task)) {
        continue;
      }
      const { id, attributes } = task;
      if (attributes.status !== TaskStatus.Running || !attributes.startedAt) {
        continue;
      }
      // A run that outlived its retryAt is presumed dead (e.g. its Kibana node crashed).
      if (!attributes.retryAt || Date.parse(attributes.retryAt) <= now) {
        continue;
      }
      startedAtByTaskId.set(id, attributes.startedAt);
    }
  }

  return startedAtByTaskId;
}

const markersFromSavedObjects = (
  savedObjects: Array<{ attributes: ApiKeyToInvalidate }>
): RunningTaskMarker[] => {
  const markers: RunningTaskMarker[] = [];
  for (const savedObject of savedObjects) {
    const { apiKeyId, taskId, taskStartedAt } = savedObject.attributes;
    if (apiKeyId && taskId && taskStartedAt) {
      markers.push({ apiKeyId, taskId, taskStartedAt });
    }
  }
  return markers;
};

const quoteKuery = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

interface CollectProtectedApiKeyIdsOpts {
  apiKeyIds: string[];
  savedObjectsClient: SavedObjectsClientContract;
  savedObjectType: string;
  /**
   * Epoch timestamp (`now - removalDelay`). Any pending invalidation marker with
   * `createdAt > gracePeriodCutoffMs` protects its `apiKeyId` so an older marker
   * from a prior failed mutation cannot bypass the grace period of a newer marker.
   */
  gracePeriodCutoffMs?: number;
}

/**
 * Returns apiKeyIds that still belong to a live run or have a newer pending invalidation marker
 * still within the removal delay grace period.
 * Every pending object for those ids is read, including objects newer than the removal delay.
 */
export async function collectApiKeyIdsProtectedByRunningTasks({
  apiKeyIds,
  savedObjectsClient,
  savedObjectType,
  gracePeriodCutoffMs,
}: CollectProtectedApiKeyIdsOpts): Promise<Set<string>> {
  // Only api_key_to_invalidate maps a plaintext apiKeyId and stores a running-task marker.
  // Alerting encrypts apiKeyId. Alerting v2 does not map it, so this filter is rejected
  // and the invalidation task stops before revoking anything.
  if (savedObjectType !== INVALIDATE_API_KEY_SO_NAME) {
    return new Set();
  }

  const uniqueApiKeyIds = [...new Set(apiKeyIds)].filter((apiKeyId) => apiKeyId.length > 0);
  if (uniqueApiKeyIds.length === 0) {
    return new Set();
  }

  const markers: RunningTaskMarker[] = [];
  const protectedApiKeyIds = new Set<string>();
  for (let offset = 0; offset < uniqueApiKeyIds.length; offset += PAGE_SIZE) {
    const batch = uniqueApiKeyIds.slice(offset, offset + PAGE_SIZE);
    const finder = savedObjectsClient.createPointInTimeFinder<ApiKeyToInvalidate>({
      type: savedObjectType,
      perPage: PAGE_SIZE,
      filter: batch
        .map((apiKeyId) => `${savedObjectType}.attributes.apiKeyId: ${quoteKuery(apiKeyId)}`)
        .join(' OR '),
      // One point in time, with _shard_doc breaking createdAt ties, so a marker cannot move between pages.
      sort: [
        { field: 'createdAt', order: 'asc' },
        { field: '_shard_doc', order: 'asc' },
      ],
    });
    try {
      for await (const response of finder.find()) {
        markers.push(...markersFromSavedObjects(response.saved_objects));
        if (gracePeriodCutoffMs !== undefined) {
          for (const savedObject of response.saved_objects) {
            const { apiKeyId, createdAt, taskId, taskStartedAt } = savedObject.attributes;
            // Running-task markers (`taskId` + `taskStartedAt`) govern lifetime via live run state
            // below; only non-task-run markers extend the removal-delay grace period.
            if (
              apiKeyId &&
              !(taskId && taskStartedAt) &&
              Date.parse(createdAt) > gracePeriodCutoffMs
            ) {
              protectedApiKeyIds.add(apiKeyId);
            }
          }
        }
      }
    } finally {
      await finder.close();
    }
  }

  const startedAtByTaskId = await getLiveRunStartedAtByTaskId(
    markers.map((marker) => marker.taskId),
    savedObjectsClient
  );
  for (const marker of markers) {
    const startedAt = startedAtByTaskId.get(marker.taskId);
    if (startedAt && Date.parse(startedAt) === Date.parse(marker.taskStartedAt)) {
      protectedApiKeyIds.add(marker.apiKeyId);
    }
  }
  return protectedApiKeyIds;
}

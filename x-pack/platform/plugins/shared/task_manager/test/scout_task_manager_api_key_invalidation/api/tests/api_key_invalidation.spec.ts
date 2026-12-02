/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { CookieHeader } from '@kbn/scout';
import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { ApiClientFixture } from '@kbn/scout/src/playwright/fixtures/scope/worker/api_client';
import { COMMON_HEADERS, TEST_TASK_TYPE } from '../../../scout_uiam_local/api/fixtures/constants';
import {
  deleteTaskManagerTaskSilently,
  queryTaskManagerEsApiKeysByType,
  readInvalidationMarkerKeyIds,
  readTaskAttributes,
  taskDocId,
} from '../../../scout_uiam_local/api/lib/helpers';
import { isUiamApiKeyRevoked } from '../lib/uiam_api_keys';

const PENDING_INVALIDATION_TYPE = 'api_key_to_invalidate';

// The server config set invalidates a queued key a few seconds after the task is removed.
const INVALIDATION_TIMEOUT_MS = 60_000;

interface TaskWithApiKeys {
  id: string;
  apiKeyId: string;
  uiamApiKeyId: string;
}

const isEsApiKeyInvalidated = async (esClient: Client, apiKeyId: string): Promise<boolean> => {
  const apiKeys = await queryTaskManagerEsApiKeysByType(esClient, TEST_TASK_TYPE);
  const apiKey = apiKeys.find(({ id }) => id === apiKeyId);
  expect(apiKey).toBeDefined();
  return apiKey!.invalidated;
};

const expectApiKeysInvalidated = async (
  esClient: Client,
  { apiKeyId, uiamApiKeyId }: TaskWithApiKeys
): Promise<void> => {
  await expect
    .poll(() => isEsApiKeyInvalidated(esClient, apiKeyId), { timeout: INVALIDATION_TIMEOUT_MS })
    .toBe(true);
  await expect
    .poll(() => isUiamApiKeyRevoked(uiamApiKeyId), { timeout: INVALIDATION_TIMEOUT_MS })
    .toBe(true);
};

const expectNoLongerPendingInvalidation = async (
  esClient: Client,
  apiKeyIds: string[]
): Promise<void> => {
  await expect
    .poll(
      async () => {
        const pending = await readInvalidationMarkerKeyIds(esClient);
        return apiKeyIds.filter((apiKeyId) => pending.includes(apiKeyId));
      },
      { timeout: INVALIDATION_TIMEOUT_MS }
    )
    .toStrictEqual([]);
};

// These tests cannot be run on MKI because they read the UIAM API keys from the local UIAM
// emulator and rely on the short invalidation delay of the server config set.
apiTest.describe(
  '[NON-MKI] Task Manager API key invalidation',
  { tag: tags.serverless.observability.complete },
  () => {
    const taskIdsToCleanup: string[] = [];
    const pendingInvalidationIdsToCleanup: string[] = [];

    const scheduleTaskWithApiKeys = async (
      apiClient: ApiClientFixture,
      esClient: Client,
      cookieHeader: CookieHeader
    ): Promise<TaskWithApiKeys> => {
      const response = await apiClient.post('internal/task_manager/schedule', {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        body: {
          task: {
            taskType: TEST_TASK_TYPE,
            params: {},
            state: {},
            // enabled: false so the task is never claimed or executed by the poller
            enabled: false,
          },
        },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      const { id } = response.body as { id: string };
      taskIdsToCleanup.push(id);

      const { userScope } = await readTaskAttributes(esClient, taskDocId(id));
      const { apiKeyId, uiamApiKeyId } = userScope as Record<string, string>;
      expect(apiKeyId).toBeDefined();
      expect(uiamApiKeyId).toBeDefined();

      return { id, apiKeyId, uiamApiKeyId };
    };

    const removeTask = async (
      apiClient: ApiClientFixture,
      cookieHeader: CookieHeader,
      taskId: string
    ): Promise<void> => {
      const response = await apiClient.delete(`internal/task_manager/tasks/${taskId}`, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
      });
      expect(response).toHaveStatusCode(200);
      taskIdsToCleanup.splice(taskIdsToCleanup.indexOf(taskId), 1);
    };

    apiTest.afterAll(async ({ apiClient, kbnClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      for (const taskId of taskIdsToCleanup) {
        await deleteTaskManagerTaskSilently(apiClient, cookieHeader, taskId);
      }
      // Left in place, a pending invalidation the task cannot get past would keep every later
      // key on this server from being invalidated.
      if (pendingInvalidationIdsToCleanup.length > 0) {
        await kbnClient.savedObjects.bulkDelete({
          objects: pendingInvalidationIdsToCleanup.map((id) => ({
            type: PENDING_INVALIDATION_TYPE,
            id,
          })),
        });
      }
    });

    apiTest(
      'invalidates the ES and UIAM API keys of a removed task',
      async ({ apiClient, esClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
        const task = await scheduleTaskWithApiKeys(apiClient, esClient, cookieHeader);

        expect(await isEsApiKeyInvalidated(esClient, task.apiKeyId)).toBe(false);
        expect(await isUiamApiKeyRevoked(task.uiamApiKeyId)).toBe(false);

        await removeTask(apiClient, cookieHeader, task.id);

        // Removing the task only queues its keys: they stay valid until the invalidation task
        // picks them up.
        const pending = await readInvalidationMarkerKeyIds(esClient);
        expect(pending).toContain(task.apiKeyId);
        expect(pending).toContain(task.uiamApiKeyId);

        await expectApiKeysInvalidated(esClient, task);
        await expectNoLongerPendingInvalidation(esClient, [task.apiKeyId, task.uiamApiKeyId]);
      }
    );

    apiTest(
      'invalidates the API keys queued behind a UIAM API key that was queued without being decrypted',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
        const task = await scheduleTaskWithApiKeys(apiClient, esClient, cookieHeader);

        // A task that is removed while its keys cannot be decrypted used to queue the encrypted
        // value as the UIAM key. UIAM can never revoke a key with it, and the invalidation task
        // failed on it on every run, before reaching the keys queued after it:
        // https://github.com/elastic/response-ops-team/issues/907
        const { uiamApiKey: encryptedUiamApiKey } = await readTaskAttributes(
          esClient,
          taskDocId(task.id)
        );
        const undecryptedApiKeyId = `scout-undecrypted-uiam-api-key-${Date.now()}`;
        const { id: undecryptedPendingInvalidationId } = await kbnClient.savedObjects.create({
          type: PENDING_INVALIDATION_TYPE,
          overwrite: false,
          attributes: {
            apiKeyId: undecryptedApiKeyId,
            uiamApiKey: encryptedUiamApiKey,
            // The oldest pending invalidation is the first one the invalidation task reads.
            createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
          },
        });
        pendingInvalidationIdsToCleanup.push(undecryptedPendingInvalidationId);
        expect(await readInvalidationMarkerKeyIds(esClient)).toContain(undecryptedApiKeyId);

        await removeTask(apiClient, cookieHeader, task.id);

        await expectApiKeysInvalidated(esClient, task);
        await expectNoLongerPendingInvalidation(esClient, [
          task.apiKeyId,
          task.uiamApiKeyId,
          undecryptedApiKeyId,
        ]);
      }
    );
  }
);

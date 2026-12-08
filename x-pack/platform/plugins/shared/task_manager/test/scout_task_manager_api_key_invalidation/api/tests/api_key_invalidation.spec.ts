/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { CookieHeader } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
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
const INVALIDATION_TASK_ID = 'invalidate_api_keys';

const INVALIDATION_TIMEOUT_MS = 60_000;
const RUN_INVALIDATION_TASK_INTERVAL_MS = 1_000;
// The `removalDelay` of the server config set.
const REMOVAL_DELAY_MS = 1_000;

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

const readPendingInvalidations = async (esClient: Client, apiKeyIds: string[]) => {
  const pending = await readInvalidationMarkerKeyIds(esClient);
  return apiKeyIds.filter((apiKeyId) => pending.includes(apiKeyId));
};

/**
 * Whether the invalidation task is waiting for its next scheduled run. The server config set puts
 * that run an hour away, so until a test asks for a run, nothing takes keys off the queue.
 */
const isInvalidationTaskWaitingForNextRun = async (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader
): Promise<boolean> => {
  const response = await apiClient.get(`internal/ftr/task_manager/${INVALIDATION_TASK_ID}`, {
    headers: { ...COMMON_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
  expect(response).toHaveStatusCode(200);
  const { status, runAt } = response.body as { status: string; runAt: string };
  return status === 'idle' && Date.parse(runAt) > Date.now();
};

const runInvalidationTask = async (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader
): Promise<void> => {
  // Answers 200 with an `error` when the task is already running, which is fine here.
  const response = await apiClient.post(
    `internal/ftr/task_manager/${INVALIDATION_TASK_ID}/run_soon`,
    {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      body: { requestImmediateClaim: true },
      responseType: 'json',
    }
  );
  expect(response).toHaveStatusCode(200);
};

/**
 * Runs the invalidation task until it has invalidated the API keys of the task. A run leaves a key
 * that was queued more recently than the removal delay, so one run is not always enough.
 */
const expectApiKeysInvalidatedByInvalidationTask = async (
  apiClient: ApiClientFixture,
  esClient: Client,
  cookieHeader: CookieHeader,
  { apiKeyId, uiamApiKeyId }: TaskWithApiKeys
): Promise<void> => {
  await expect
    .poll(
      async () => {
        await runInvalidationTask(apiClient, cookieHeader);
        return {
          esApiKeyInvalidated: await isEsApiKeyInvalidated(esClient, apiKeyId),
          uiamApiKeyRevoked: await isUiamApiKeyRevoked(uiamApiKeyId),
        };
      },
      { timeout: INVALIDATION_TIMEOUT_MS, intervals: [RUN_INVALIDATION_TASK_INTERVAL_MS] }
    )
    .toStrictEqual({ esApiKeyInvalidated: true, uiamApiKeyRevoked: true });
};

/**
 * Waits until the invalidation task reads a pending invalidation that was just queued. A run that
 * starts before its removal delay has passed would handle the older ones without it.
 */
const waitForRemovalDelay = async (createdAt: string): Promise<void> => {
  await expect
    .poll(() => Date.now() - Date.parse(createdAt) > REMOVAL_DELAY_MS, {
      timeout: INVALIDATION_TIMEOUT_MS,
    })
    .toBe(true);
};

// These tests cannot be run on MKI because they read the UIAM API keys from the local UIAM
// emulator and rely on the invalidation task settings of the server config set. Only the local
// target is tagged, so that a run against a cloud project does not select them.
apiTest.describe(
  '[NON-MKI] Task Manager API key invalidation',
  { tag: ['@local-serverless-observability_complete'] },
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

    // A run that Kibana started on its own, or that an earlier test asked for, would take keys
    // off the queue while a test still expects them there.
    apiTest.beforeEach(async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      await expect
        .poll(() => isInvalidationTaskWaitingForNextRun(apiClient, cookieHeader), {
          timeout: INVALIDATION_TIMEOUT_MS,
        })
        .toBe(true);
    });

    apiTest.afterAll(async ({ apiClient, kbnClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      for (const taskId of taskIdsToCleanup) {
        await deleteTaskManagerTaskSilently(apiClient, cookieHeader, taskId);
      }
      // Left in place, a pending invalidation the task cannot get past would keep every other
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
        const apiKeyIds = [task.apiKeyId, task.uiamApiKeyId];

        expect(await isEsApiKeyInvalidated(esClient, task.apiKeyId)).toBe(false);
        expect(await isUiamApiKeyRevoked(task.uiamApiKeyId)).toBe(false);

        await removeTask(apiClient, cookieHeader, task.id);

        // Removing the task only queues its keys: they stay valid until the invalidation task
        // picks them up.
        expect(await readPendingInvalidations(esClient, apiKeyIds)).toStrictEqual(apiKeyIds);
        expect(await isEsApiKeyInvalidated(esClient, task.apiKeyId)).toBe(false);
        expect(await isUiamApiKeyRevoked(task.uiamApiKeyId)).toBe(false);

        await expectApiKeysInvalidatedByInvalidationTask(apiClient, esClient, cookieHeader, task);
        await expect.poll(() => readPendingInvalidations(esClient, apiKeyIds)).toStrictEqual([]);
      }
    );

    apiTest(
      'invalidates the API keys queued behind a UIAM API key that was queued without being decrypted',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
        const task = await scheduleTaskWithApiKeys(apiClient, esClient, cookieHeader);

        // A task that is removed while its keys cannot be decrypted used to queue the encrypted
        // value as the UIAM key. UIAM can never revoke a key with it, and the invalidation task
        // failed on it on every run, before reaching the keys it reads after it:
        // https://github.com/elastic/response-ops-team/issues/907
        const { uiamApiKey: encryptedUiamApiKey } = await readTaskAttributes(
          esClient,
          taskDocId(task.id)
        );

        await removeTask(apiClient, cookieHeader, task.id);

        // The newest pending invalidation is the first one the invalidation task reads, so it is
        // queued after the keys of the task.
        const undecryptedApiKeyId = `scout-undecrypted-uiam-api-key-${Date.now()}`;
        const createdAt = new Date().toISOString();
        const { id: undecryptedPendingInvalidationId } = await kbnClient.savedObjects.create({
          type: PENDING_INVALIDATION_TYPE,
          overwrite: false,
          attributes: {
            apiKeyId: undecryptedApiKeyId,
            uiamApiKey: encryptedUiamApiKey,
            createdAt,
          },
        });
        pendingInvalidationIdsToCleanup.push(undecryptedPendingInvalidationId);

        const apiKeyIds = [undecryptedApiKeyId, task.apiKeyId, task.uiamApiKeyId];
        expect(await readPendingInvalidations(esClient, apiKeyIds)).toStrictEqual(apiKeyIds);

        await waitForRemovalDelay(createdAt);
        await expectApiKeysInvalidatedByInvalidationTask(apiClient, esClient, cookieHeader, task);
        await expect.poll(() => readPendingInvalidations(esClient, apiKeyIds)).toStrictEqual([]);
      }
    );

    apiTest(
      'invalidates the API keys queued behind a pending invalidation that cannot be decrypted',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
        const task = await scheduleTaskWithApiKeys(apiClient, esClient, cookieHeader);

        await removeTask(apiClient, cookieHeader, task.id);

        // The newest pending invalidation is the first one the invalidation task reads, so it is
        // queued after the keys of the task.
        const createdAt = new Date().toISOString();
        const { id: undecryptablePendingInvalidationId } = await kbnClient.savedObjects.create({
          type: PENDING_INVALIDATION_TYPE,
          overwrite: false,
          attributes: {
            apiKeyId: `scout-uiam-api-key-${Date.now()}`,
            uiamApiKey: 'essu_scout_api_key_invalidation',
            createdAt,
          },
        });
        pendingInvalidationIdsToCleanup.push(undecryptablePendingInvalidationId);

        // The UIAM key is encrypted together with the id of the key, so it can no longer be
        // decrypted once another id is stored in its place.
        const undecryptableApiKeyId = `scout-undecryptable-uiam-api-key-${Date.now()}`;
        await kbnClient.savedObjects.update({
          type: PENDING_INVALIDATION_TYPE,
          id: undecryptablePendingInvalidationId,
          attributes: { apiKeyId: undecryptableApiKeyId },
        });

        const apiKeyIds = [undecryptableApiKeyId, task.apiKeyId, task.uiamApiKeyId];
        expect(await readPendingInvalidations(esClient, apiKeyIds)).toStrictEqual(apiKeyIds);

        await waitForRemovalDelay(createdAt);
        await expectApiKeysInvalidatedByInvalidationTask(apiClient, esClient, cookieHeader, task);
        // The one that cannot be decrypted stays queued, without holding back the others.
        await expect
          .poll(() => readPendingInvalidations(esClient, apiKeyIds))
          .toStrictEqual([undecryptableApiKeyId]);
      }
    );
  }
);

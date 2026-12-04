/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import { schema } from '@kbn/config-schema';
import { tags } from '@kbn/scout';
import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { apiTest } from '../fixtures';
import { COMMON_HEADERS, TEST_TASK_TYPE } from '../fixtures/constants';
import { deleteTaskManagerTaskSilently, readTaskAttributes, taskDocId } from '../lib/helpers';
import { getUiamKeyCreator } from '../lib/uiam_key_store';
import type { UiamApiKey } from '../lib/uiam_keys';
import {
  EXTERNAL_UIAM_KEY_HEADERS,
  grantInternalUiamKey,
  internalUiamKeyHeaders,
  revokeUiamKey,
} from '../lib/uiam_keys';

/**
 * Reads the id of the UIAM API key Task Manager keeps for a task. The key itself is stored
 * encrypted, so its id is all a test can look up.
 */
const getTaskUiamApiKeyId = async (esClient: Client, taskId: string): Promise<string> => {
  const { userScope } = await readTaskAttributes(esClient, taskDocId(taskId));
  return schema
    .object({ uiamApiKeyId: schema.string() }, { unknowns: 'ignore' })
    .validate(userScope).uiamApiKeyId;
};

/** Schedules a disabled task from a request with the given headers, asking for a copy of its key. */
const scheduleTaskWithCopiedKey = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>
): Promise<string> => {
  const response = await apiClient.post<{ id: string }>('internal/task_manager/schedule', {
    headers: { ...COMMON_HEADERS, ...headers },
    responseType: 'json',
    body: {
      task: { taskType: TEST_TASK_TYPE, params: {}, state: {}, enabled: false },
      cloneApiKey: true,
    },
  });
  expect(response).toHaveStatusCode(200);
  return response.body.id;
};

// These tests cannot be run on MKI because they rely on the Mock IdP UIAM setup, and they read the
// local UIAM server's key store directly.
apiTest.describe(
  '[NON-MKI] Task Manager copies the UIAM API key of the request that schedules a task',
  { tag: tags.serverless.observability.complete },
  () => {
    const taskIdsToCleanup: string[] = [];
    // Deleting a task only invalidates its own copy, so the keys the tests grant are revoked here.
    const sourceKeysToCleanup: UiamApiKey[] = [];

    apiTest.afterAll(async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      for (const taskId of taskIdsToCleanup) {
        await deleteTaskManagerTaskSilently(apiClient, cookieHeader, taskId);
      }
      for (const sourceKey of sourceKeysToCleanup) {
        await revokeUiamKey(apiClient, sourceKey);
      }
    });

    apiTest('keeps the creator of an internal key', async ({ apiClient, esClient, samlAuth }) => {
      // 1. Log in as a user and grant an internal key from the session, so the key is created by
      // that user.
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const sourceKey = await grantInternalUiamKey({
        apiClient,
        cookieHeader,
        name: 'scout-grant-or-clone-task-source-key',
      });
      sourceKeysToCleanup.push(sourceKey);
      const sourceCreator = await getUiamKeyCreator(sourceKey.id);
      expect(sourceCreator.creator_type).toBe('user');

      // 2. Schedule a task from a request authenticated with that internal key. An internal key
      // only authenticates on a real request when it carries an attestation, the way Kibana's
      // own loopback callers send it.
      const taskId = await scheduleTaskWithCopiedKey(
        apiClient,
        internalUiamKeyHeaders(sourceKey.apiKey)
      );
      taskIdsToCleanup.push(taskId);

      // 3. The task holds a key of its own, whose creator is still the user. A grant from the
      // source key would have been created by the key.
      const uiamApiKeyId = await getTaskUiamApiKeyId(esClient, taskId);
      expect(uiamApiKeyId).not.toBe(sourceKey.id);
      expect(await getUiamKeyCreator(uiamApiKeyId)).toStrictEqual(sourceCreator);
    });

    apiTest('keeps a user as the creator of an external key', async ({ apiClient, esClient }) => {
      // The seeded external key is created by whichever user logged in last, and other specs
      // log in concurrently, so the test checks that the copy belongs to a user, not to a key.
      const taskId = await scheduleTaskWithCopiedKey(apiClient, EXTERNAL_UIAM_KEY_HEADERS);
      taskIdsToCleanup.push(taskId);

      const uiamApiKeyId = await getTaskUiamApiKeyId(esClient, taskId);
      const { creator_type: creatorType } = await getUiamKeyCreator(uiamApiKeyId);
      expect(creatorType).toBe('user');
    });
  }
);

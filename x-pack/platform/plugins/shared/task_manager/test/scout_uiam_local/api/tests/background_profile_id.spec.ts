/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import { schema } from '@kbn/config-schema';
import { tags } from '@kbn/scout';
import type { ApiClientFixture, CookieHeader } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import { apiTest } from '../fixtures';
import { COMMON_HEADERS } from '../fixtures/constants';
import {
  deleteTaskManagerTaskSilently,
  parseTaskState,
  readTaskAttributes,
  taskDocId,
} from '../lib/helpers';
import {
  type UiamApiKey,
  EXTERNAL_UIAM_KEY_HEADERS,
  getUiamKeyProfileId,
  grantInternalUiamKey,
  internalUiamKeyHeaders,
  revokeUiamKey,
} from '../test_helpers/uiam_keys';

const RUN_TIMEOUT_MS = 30_000;
// A profile ID Elasticsearch derives for a Cloud user. The seeded external key is re-created by
// every login with whoever logged in as its creator, so the external-key tests check that a task
// resolves a user's profile ID, not a specific one.
const CLOUD_USER_PROFILE_ID = /^u_[A-Za-z0-9_-]+_\d+$/;

/** Schedules a profile recorder task from a request with the given headers. */
const scheduleProfileTask = async (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  body: { cloneApiKey?: boolean; scheduleChild?: boolean } = {}
): Promise<string> => {
  const response = await apiClient.post<{ id: string }>('internal/test_endpoints/profile/tasks', {
    headers: { ...COMMON_HEADERS, ...headers },
    responseType: 'json',
    body,
  });
  expect(response).toHaveStatusCode(200);
  return response.body.id;
};

/** Returns the child a profile recorder task scheduled during its run. */
const getChildTaskId = (state: Record<string, unknown>): string =>
  schema.object({ childTaskId: schema.string() }, { unknowns: 'ignore' }).validate(state)
    .childTaskId;

/** Reads the profile ID Task Manager stored for a task, if any. */
const getStoredProfileId = async (
  esClient: Client,
  taskId: string
): Promise<string | undefined> => {
  const { userScope } = await readTaskAttributes(esClient, taskDocId(taskId));
  return schema
    .object({ userProfileId: schema.maybe(schema.string()) }, { unknowns: 'ignore' })
    .validate(userScope).userProfileId;
};

/** Waits for the task's first run and returns what it recorded. */
const waitForTaskRun = async (esClient: Client, taskId: string) => {
  let state: Record<string, unknown> = {};
  await expect
    .poll(
      async () => {
        const { state: rawState } = await readTaskAttributes(esClient, taskDocId(taskId));
        state = parseTaskState(rawState);
        return 'profileId' in state;
      },
      { timeout: RUN_TIMEOUT_MS, message: `task ${taskId} did not record a run` }
    )
    .toBe(true);
  return state;
};

apiTest.describe(
  '[NON-MKI] Profile ID of background work',
  { tag: tags.serverless.observability.complete },
  () => {
    let cookieHeader: CookieHeader;
    let sessionProfileId: string;
    let sourceKey: UiamApiKey;
    let sourceKeyProfileId: string;
    const taskIds: string[] = [];

    apiTest.beforeAll(async ({ apiClient, samlAuth }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
      const me = await apiClient.get<{ profile_uid: string }>('internal/security/me', {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(me).toHaveStatusCode(200);
      sessionProfileId = me.body.profile_uid;
      expect(typeof sessionProfileId).toBe('string');

      sourceKey = await grantInternalUiamKey({
        apiClient,
        cookieHeader,
        name: 'scout-background-profile-source-key',
      });
      sourceKeyProfileId = await getUiamKeyProfileId(apiClient, sourceKey.apiKey);
    });

    apiTest.afterAll(async ({ apiClient }) => {
      for (const taskId of taskIds) {
        await deleteTaskManagerTaskSilently(apiClient, cookieHeader, taskId);
      }
      if (sourceKey) {
        await revokeUiamKey(apiClient, sourceKey);
      }
    });

    apiTest(
      'background task scheduled from a session resolves the session profile ID',
      async ({ apiClient, esClient }) => {
        const taskId = await scheduleProfileTask(apiClient, cookieHeader);
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toBe(sessionProfileId);
      }
    );

    apiTest(
      'background task scheduled with an internal key and a copy of it resolves the key creator profile ID',
      async ({ apiClient, esClient }) => {
        const taskId = await scheduleProfileTask(
          apiClient,
          internalUiamKeyHeaders(sourceKey.apiKey),
          {
            cloneApiKey: true,
          }
        );
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toBe(sourceKeyProfileId);
      }
    );

    apiTest(
      'background task scheduled with an external key resolves the profile ID of a user',
      async ({ apiClient, esClient }) => {
        const taskId = await scheduleProfileTask(apiClient, EXTERNAL_UIAM_KEY_HEADERS);
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toMatch(CLOUD_USER_PROFILE_ID);
      }
    );

    apiTest(
      'background task scheduled with a copy of an external key resolves the profile ID of a user',
      async ({ apiClient, esClient }) => {
        const taskId = await scheduleProfileTask(apiClient, EXTERNAL_UIAM_KEY_HEADERS, {
          cloneApiKey: true,
        });
        taskIds.push(taskId);

        expect((await waitForTaskRun(esClient, taskId)).profileId).toMatch(CLOUD_USER_PROFILE_ID);
      }
    );

    apiTest(
      'background task scheduled by another task resolves the profile ID of the parent',
      async ({ apiClient, esClient }) => {
        const parentId = await scheduleProfileTask(apiClient, cookieHeader, {
          scheduleChild: true,
        });
        taskIds.push(parentId);

        const parentState = await waitForTaskRun(esClient, parentId);
        // Registered first, so teardown removes the child even when an assertion below fails.
        const childTaskId = getChildTaskId(parentState);
        taskIds.push(childTaskId);
        expect(parentState.profileId).toBe(sessionProfileId);

        expect((await waitForTaskRun(esClient, childTaskId)).profileId).toBe(sessionProfileId);
      }
    );

    apiTest(
      'background task scheduled by a task with a copy of an internal key resolves the key creator profile ID',
      async ({ apiClient, esClient }) => {
        // A key stores no profile ID, so the child can resolve it only from the creator of its copy.
        const parentId = await scheduleProfileTask(
          apiClient,
          internalUiamKeyHeaders(sourceKey.apiKey),
          { cloneApiKey: true, scheduleChild: true }
        );
        taskIds.push(parentId);

        const parentState = await waitForTaskRun(esClient, parentId);
        const childTaskId = getChildTaskId(parentState);
        taskIds.push(childTaskId);
        expect(parentState.profileId).toBe(sourceKeyProfileId);

        const childState = await waitForTaskRun(esClient, childTaskId);
        expect(await getStoredProfileId(esClient, childTaskId)).toBeUndefined();
        expect(childState.profileId).toBe(sourceKeyProfileId);
      }
    );
  }
);

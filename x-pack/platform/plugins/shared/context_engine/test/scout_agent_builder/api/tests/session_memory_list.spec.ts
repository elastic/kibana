/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { Client } from '@elastic/elasticsearch';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { KibanaRole, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, testData, withQuery } from '../fixtures';

const { API_HEADERS, CONTEXT_ENGINE_READ, SESSION_MEMORY_FORGET_PATH, SESSION_MEMORY_LIST_PATH } =
  testData;

const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';
const KIBANA_ORIGIN_HEADERS = { 'x-elastic-product-origin': 'kibana' };
const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';
const MODEL_WARM_UP_TIMEOUT_MS = 5 * 60_000;
const MODEL_WARM_UP_INTERVAL_MS = 5_000;
const HOOK_TIMEOUT_MS = MODEL_WARM_UP_TIMEOUT_MS + 2 * 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface GlobalUiSettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

interface ListedMemory {
  id: string;
  session_id: string;
  ai_index_ids?: string[];
  date: string;
  content: string;
  attributes?: Record<string, string>;
}

const RUN_ID = randomUUID().slice(0, 8);
const SEED_ROLE_NAME = `ce-scout-list-seed-${RUN_ID}`;
const SEED_USERNAME = `ce-scout-list-seed-${RUN_ID}`;
const SEED_PASSWORD = `scout-seed-${randomUUID()}`;
const OTHER_USER_ID = `scout-list-other-user-${RUN_ID}`;

const SESSION_A = `session-list-a-${RUN_ID}`;
const SESSION_B = `session-list-b-${RUN_ID}`;
const OTHER_USER_SESSION = `session-list-other-${RUN_ID}`;
const WARM_UP_SESSION = `session-list-warm-up-${RUN_ID}`;
const BURIED_USER_ID = `scout-list-buried-user-${RUN_ID}`;
const BURIED_SESSION = `session-list-buried-${RUN_ID}`;
const BURYING_SESSION = `session-list-burying-${RUN_ID}`;
const LISTED_SESSION_IDS = [SESSION_A, SESSION_B];
const TEST_SESSION_IDS = [
  SESSION_A,
  SESSION_B,
  OTHER_USER_SESSION,
  WARM_UP_SESSION,
  BURIED_SESSION,
  BURYING_SESSION,
];

const OLDER_ID = `mem-list-older-${RUN_ID}`;
const NEWER_ID = `mem-list-newer-${RUN_ID}`;
const MOVED_ID = `mem-list-moved-${RUN_ID}`;
const FORGOTTEN_ID = `mem-list-forgotten-${RUN_ID}`;
const OTHER_SESSION_ID = `mem-list-other-session-${RUN_ID}`;
const OTHER_USER_MEMORY_ID = `mem-list-other-user-${RUN_ID}`;
const BURIED_ID = `mem-list-buried-${RUN_ID}`;

/** The most memories the route lists, `MAX_SESSION_MEMORY_LIST_SIZE` in the plugin. */
const LIST_SIZE = 1000;

const READ_ONLY_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [CONTEXT_ENGINE_READ],
};

const MANAGE_MEMORY_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { contextEngine: ['all', 'manage_memory'] }, spaces: ['*'] }],
};

const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

apiTest.describe('context engine session memory list API', { tag: tags.stateful.classic }, () => {
  let initialMemorySetting: { value: boolean | undefined } | undefined;
  let seedEsClient: Client;
  let readOnlyCredentials: RoleApiCredentials;
  let manageMemoryCredentials: RoleApiCredentials;
  let callerProfileUid: string;

  const headersOf = ({ apiKeyHeader }: RoleApiCredentials) => ({ ...apiKeyHeader, ...API_HEADERS });

  apiTest.beforeAll(async ({ requestAuth, kbnClient, esClient, config }) => {
    apiTest.setTimeout(HOOK_TIMEOUT_MS);
    const { data } = await kbnClient.request<GlobalUiSettingsResponse>({
      method: 'GET',
      path: GLOBAL_SETTINGS_PATH,
    });
    initialMemorySetting = {
      value: data.settings?.[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]?.userValue,
    };
    await kbnClient.uiSettings.updateGlobal({ [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true });
    await kbnClient.uiSettings.waitForEventualCacheRefresh();

    await esClient.security.putRole({
      name: SEED_ROLE_NAME,
      refresh: 'wait_for',
      indices: [
        {
          names: [SESSION_MEMORY_DATA_STREAM],
          privileges: ['all'],
          allow_restricted_indices: true,
        },
      ],
    });
    await esClient.security.putUser({
      username: SEED_USERNAME,
      password: SEED_PASSWORD,
      roles: [SEED_ROLE_NAME],
      refresh: 'wait_for',
    });
    seedEsClient = new Client({
      node: config.hosts.elasticsearch,
      auth: { username: SEED_USERNAME, password: SEED_PASSWORD },
      headers: KIBANA_ORIGIN_HEADERS,
      tls: { rejectUnauthorized: false },
    });

    readOnlyCredentials = await requestAuth.getApiKeyForCustomRole(READ_ONLY_ROLE);
    manageMemoryCredentials = await requestAuth.getApiKeyForCustomRole(MANAGE_MEMORY_ROLE);

    const { api_keys: apiKeys } = await esClient.security.getApiKey({
      id: readOnlyCredentials.apiKey.id,
      with_profile_uid: true,
    });
    const profileUid = apiKeys[0]?.profile_uid;
    expect(profileUid).toBeDefined();
    callerProfileUid = profileUid as string;

    const revision = (
      id: string,
      sessionId: string,
      ageSeconds: number,
      extra: Record<string, unknown> = {}
    ) => ({
      '@timestamp': secondsAgo(ageSeconds),
      id,
      space: DEFAULT_SPACE_ID,
      session_id: sessionId,
      user_id: callerProfileUid,
      ai_index_id: [],
      content: `content of ${id}`,
      ...extra,
    });
    const seed = (docs: Array<Record<string, unknown>>) =>
      seedEsClient.bulk({
        operations: docs.flatMap((doc) => [
          { create: { _index: SESSION_MEMORY_DATA_STREAM } },
          doc,
        ]),
        refresh: true,
      });

    // Indexing a memory's content runs the embedding model, which a fresh cluster is still
    // downloading. One memory is written again until that works, then the rest in one go.
    const warmUpDeadline = Date.now() + MODEL_WARM_UP_TIMEOUT_MS;
    for (;;) {
      const warmUp = await seed([revision(`mem-list-warm-up-${RUN_ID}`, WARM_UP_SESSION, 300)]);
      if (!warmUp.errors) {
        break;
      }
      const reason = JSON.stringify(warmUp.items);
      const retryable = reason.includes('download task is currently running');
      if (!retryable || Date.now() > warmUpDeadline) {
        throw new Error(`Could not seed a session memory: ${reason.slice(0, 500)}`);
      }
      await sleep(MODEL_WARM_UP_INTERVAL_MS);
    }

    const seeded = await seed([
      revision(OLDER_ID, SESSION_A, 120, { attributes: { path: '/scratch/older.md' } }),
      revision(NEWER_ID, SESSION_A, 60, { ai_index_id: ['ops-memory'] }),
      // First written in session A, then revised into session B: the latest revision decides.
      revision(MOVED_ID, SESSION_A, 110),
      revision(MOVED_ID, SESSION_B, 50, { content: 'the revised content' }),
      revision(FORGOTTEN_ID, SESSION_A, 100),
      revision(OTHER_SESSION_ID, SESSION_B, 90),
      revision(OTHER_USER_MEMORY_ID, OTHER_USER_SESSION, 80, { user_id: OTHER_USER_ID }),
    ]);
    expect(seeded.errors).toBe(false);

    // One live memory of another user, older than more forgotten memories than one list holds.
    // The tombstones share a timestamp, so reading past them also depends on their ids.
    const forgottenAt = secondsAgo(30);
    const buried = await seed([
      revision(BURIED_ID, BURIED_SESSION, 600, { user_id: BURIED_USER_ID }),
      ...Array.from({ length: LIST_SIZE + 1 }, (_, index) => ({
        '@timestamp': forgottenAt,
        id: `mem-list-burying-${RUN_ID}-${index}`,
        space: DEFAULT_SPACE_ID,
        session_id: BURYING_SESSION,
        user_id: BURIED_USER_ID,
        ai_index_id: [],
        deleted_at: forgottenAt,
      })),
    ]);
    expect(buried.errors).toBe(false);
  });

  apiTest.afterAll(async ({ kbnClient, esClient }) => {
    const cleanupErrors: unknown[] = [];
    try {
      if (seedEsClient) {
        try {
          await seedEsClient.deleteByQuery(
            {
              index: SESSION_MEMORY_DATA_STREAM,
              query: { terms: { session_id: TEST_SESSION_IDS } },
              refresh: true,
            },
            { ignore: [404] }
          );
        } catch (error) {
          cleanupErrors.push(error);
        } finally {
          await seedEsClient.close().catch((error) => cleanupErrors.push(error));
        }
      }
      await esClient.security
        .deleteUser({ username: SEED_USERNAME }, { ignore: [404] })
        .finally(() => esClient.security.deleteRole({ name: SEED_ROLE_NAME }, { ignore: [404] }))
        .catch((error) => cleanupErrors.push(error));
    } finally {
      if (initialMemorySetting) {
        if (initialMemorySetting.value === undefined) {
          await kbnClient.request({
            method: 'DELETE',
            path: `${GLOBAL_SETTINGS_PATH}/${CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID}`,
          });
        } else {
          await kbnClient.uiSettings.updateGlobal({
            [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: initialMemorySetting.value,
          });
        }
        await kbnClient.uiSettings.waitForEventualCacheRefresh();
      }
    }

    if (cleanupErrors.length > 0) {
      throw cleanupErrors.length === 1
        ? cleanupErrors[0]
        : new AggregateError(cleanupErrors, 'Session memory list teardown failed');
    }
  });

  apiTest(
    "lists the caller's live memories, the latest revision of each, most recently revised first",
    async ({ apiClient }) => {
      const headers = headersOf(readOnlyCredentials);

      await apiTest.step('one session, with only the read privilege', async () => {
        const response = await apiClient.get(
          withQuery(SESSION_MEMORY_LIST_PATH, { session_id: SESSION_A }),
          { headers, responseType: 'json' }
        );

        expect(response).toHaveStatusCode(200);
        const { memories } = response.body as { memories: ListedMemory[] };
        // The memory revised into session B is not listed under A.
        expect(memories.map(({ id }) => id)).toStrictEqual([NEWER_ID, FORGOTTEN_ID, OLDER_ID]);
        expect(memories[0]).toMatchObject({
          id: NEWER_ID,
          session_id: SESSION_A,
          ai_index_ids: ['ops-memory'],
          content: `content of ${NEWER_ID}`,
        });
        expect(memories[0].attributes).toBeUndefined();
        expect(memories[2]).toMatchObject({
          id: OLDER_ID,
          session_id: SESSION_A,
          ai_index_ids: [],
          attributes: { path: '/scratch/older.md' },
        });
      });

      await apiTest.step('every session of the caller, and nobody else', async () => {
        const response = await apiClient.get(SESSION_MEMORY_LIST_PATH, {
          headers,
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        const { memories } = response.body as { memories: ListedMemory[] };
        const seeded = memories.filter(({ session_id: sessionId }) =>
          LISTED_SESSION_IDS.includes(sessionId)
        );
        expect(seeded.map(({ id }) => id)).toStrictEqual([
          MOVED_ID,
          NEWER_ID,
          OTHER_SESSION_ID,
          FORGOTTEN_ID,
          OLDER_ID,
        ]);
        expect(seeded[0]).toMatchObject({
          id: MOVED_ID,
          session_id: SESSION_B,
          content: 'the revised content',
        });
      });
    }
  );

  apiTest('leaves out a memory once it is forgotten', async ({ apiClient }) => {
    // Forgetting is a write, and it is the caller's own memory only with `manage_memory`.
    const forgetResponse = await apiClient.post(SESSION_MEMORY_FORGET_PATH, {
      headers: headersOf(manageMemoryCredentials),
      responseType: 'json',
      body: { user_id: callerProfileUid, ids: [FORGOTTEN_ID] },
    });
    expect(forgetResponse).toHaveStatusCode(200);
    expect(forgetResponse.body).toStrictEqual({
      results: [{ id: FORGOTTEN_ID, outcome: 'forgotten' }],
    });
    await seedEsClient.indices.refresh({ index: SESSION_MEMORY_DATA_STREAM });

    const response = await apiClient.get(
      withQuery(SESSION_MEMORY_LIST_PATH, { session_id: SESSION_A }),
      { headers: headersOf(readOnlyCredentials), responseType: 'json' }
    );

    expect(response).toHaveStatusCode(200);
    const { memories } = response.body as { memories: ListedMemory[] };
    expect(memories.map(({ id }) => id)).toStrictEqual([NEWER_ID, OLDER_ID]);
  });

  apiTest("reads another user's memories only with manage_memory", async ({ apiClient }) => {
    const path = withQuery(SESSION_MEMORY_LIST_PATH, { user_id: OTHER_USER_ID });

    const refused = await apiClient.get(path, {
      headers: headersOf(readOnlyCredentials),
      responseType: 'json',
    });
    expect(refused).toHaveStatusCode(403);
    expect(refused.body).toMatchObject({
      message: expect.stringContaining('contextEngine:manage_memory'),
    });

    const allowed = await apiClient.get(path, {
      headers: headersOf(manageMemoryCredentials),
      responseType: 'json',
    });
    expect(allowed).toHaveStatusCode(200);
    const { memories } = allowed.body as { memories: ListedMemory[] };
    expect(memories.map(({ id }) => id)).toStrictEqual([OTHER_USER_MEMORY_ID]);
  });

  apiTest(
    'lists a live memory that is older than more forgotten ones than a list holds',
    async ({ apiClient }) => {
      const headers = headersOf(manageMemoryCredentials);

      const everySession = await apiClient.get(
        withQuery(SESSION_MEMORY_LIST_PATH, { user_id: BURIED_USER_ID }),
        { headers, responseType: 'json' }
      );
      expect(everySession).toHaveStatusCode(200);
      const { memories } = everySession.body as { memories: ListedMemory[] };
      expect(memories.map(({ id }) => id)).toStrictEqual([BURIED_ID]);

      const forgottenSession = await apiClient.get(
        withQuery(SESSION_MEMORY_LIST_PATH, {
          user_id: BURIED_USER_ID,
          session_id: BURYING_SESSION,
        }),
        { headers, responseType: 'json' }
      );
      expect(forgottenSession).toHaveStatusCode(200);
      expect(forgottenSession.body).toStrictEqual({ memories: [] });
    }
  );

  apiTest('rejects a parameter it does not take', async ({ apiClient }) => {
    const response = await apiClient.get(withQuery(SESSION_MEMORY_LIST_PATH, { limit: 10 }), {
      headers: headersOf(readOnlyCredentials),
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(400);
  });

  apiTest('returns 404 while memory is turned off', async ({ apiClient, kbnClient }) => {
    await kbnClient.uiSettings.updateGlobal({ [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: false });
    await kbnClient.uiSettings.waitForEventualCacheRefresh();
    try {
      const response = await apiClient.get(SESSION_MEMORY_LIST_PATH, {
        headers: headersOf(readOnlyCredentials),
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(404);
    } finally {
      await kbnClient.uiSettings.updateGlobal({ [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true });
      await kbnClient.uiSettings.waitForEventualCacheRefresh();
    }
  });
});

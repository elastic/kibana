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
import { apiTest, registerAiIndex, testData } from '../fixtures';

const {
  AI_INDEX_COLLECTION_PATH,
  API_HEADERS,
  CONTEXT_ENGINE_READ,
  INTERNAL_API_HEADERS,
  SESSION_EVENTS_SAVE_PATH,
  aiIndexDreamingPath,
} = testData;

const SESSION_EVENTS_DATA_STREAM = '.context-engine-session-events';
const KIBANA_ORIGIN_HEADERS = { 'x-elastic-product-origin': 'kibana' };
const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';

interface GlobalUiSettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

const RUN_ID = randomUUID().slice(0, 8);
const OTHER_SPACE_ID = `ce-events-other-${RUN_ID}`;
const WRITABLE_INDEX = `ai-index-idx-scout-events-writable-${RUN_ID}`;
const FORBIDDEN_INDEX = `ai-index-idx-scout-events-forbidden-${RUN_ID}`;
const WRITABLE_AI_INDEX_ID = `scout-events-writable-${RUN_ID}`;
const DREAMING_OFF_AI_INDEX_ID = `scout-events-dreaming-off-${RUN_ID}`;
const FORBIDDEN_AI_INDEX_ID = `scout-events-forbidden-${RUN_ID}`;
const DEFAULT_SPACE_AI_INDEX_ID = `scout-events-default-space-${RUN_ID}`;
const TARGET_USER_ID = `scout-other-user-${RUN_ID}`;
const EVENTS_ROLE_NAME = `ce-scout-events-read-${RUN_ID}`;
const EVENTS_USERNAME = `ce-scout-events-read-${RUN_ID}`;
const EVENTS_PASSWORD = `scout-events-${randomUUID()}`;

const DENIED_SESSION_ID = `session-denied-${RUN_ID}`;
const OWN_SESSION_ID = `session-own-${RUN_ID}`;
const MANAGED_SESSION_ID = `session-managed-${RUN_ID}`;
const MIXED_INDEX_SESSION_ID = `session-mixed-index-${RUN_ID}`;
const ALL_DROPPED_INDEX_SESSION_ID = `session-all-dropped-index-${RUN_ID}`;
const TEST_SESSION_IDS = [
  DENIED_SESSION_ID,
  OWN_SESSION_ID,
  MANAGED_SESSION_ID,
  MIXED_INDEX_SESSION_ID,
  ALL_DROPPED_INDEX_SESSION_ID,
];

const DREAMING_ON_BODY = { enabled: true, facts: [{ type: 'preference' }] };

const spacePath = (spaceId: string, path: string) => `s/${spaceId}/${path}`;

const metaEvent = (id: string) => ({
  id,
  type: 'meta',
  turn_id: 'turn-1',
  event_at: '2026-11-16T09:58:00.000Z',
});

const READ_ONLY_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [CONTEXT_ENGINE_READ],
};

const OTHER_SPACE_WRITE_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: [WRITABLE_INDEX], privileges: ['write'] }],
  },
  kibana: [
    {
      base: [],
      feature: { contextEngine: ['all'] },
      spaces: [OTHER_SPACE_ID],
    },
  ],
};

const DEFAULT_SPACE_MANAGE_MEMORY_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: [WRITABLE_INDEX], privileges: ['write'] }],
  },
  kibana: [
    {
      base: [],
      feature: { contextEngine: ['all', 'manage_memory'] },
      spaces: [DEFAULT_SPACE_ID],
    },
    {
      base: [],
      feature: { contextEngine: ['all'] },
      spaces: [OTHER_SPACE_ID],
    },
  ],
};

const OTHER_SPACE_MANAGE_MEMORY_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: [WRITABLE_INDEX], privileges: ['write'] }],
  },
  kibana: [
    {
      base: [],
      feature: { contextEngine: ['all', 'manage_memory'] },
      spaces: [OTHER_SPACE_ID],
    },
  ],
};

apiTest.describe('context engine session events API', { tag: tags.stateful.classic }, () => {
  let initialMemorySetting: { value: boolean | undefined } | undefined;
  let spaceCreated = false;
  let eventsEsClient: Client;
  let adminCredentials: RoleApiCredentials;
  let readOnlyCredentials: RoleApiCredentials;
  let otherSpaceWriteCredentials: RoleApiCredentials;
  let defaultSpaceManageMemoryCredentials: RoleApiCredentials;
  let otherSpaceManageMemoryCredentials: RoleApiCredentials;

  apiTest.beforeAll(async ({ requestAuth, kbnClient, esClient, apiClient, config }) => {
    const { data } = await kbnClient.request<GlobalUiSettingsResponse>({
      method: 'GET',
      path: GLOBAL_SETTINGS_PATH,
    });
    initialMemorySetting = {
      value: data.settings?.[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]?.userValue,
    };

    await kbnClient.uiSettings.updateGlobal({
      [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true,
    });
    await kbnClient.uiSettings.waitForEventualCacheRefresh();

    await kbnClient.spaces.create({ id: OTHER_SPACE_ID, name: 'CE session events other space' });
    spaceCreated = true;

    await esClient.indices.create({ index: WRITABLE_INDEX });
    await esClient.indices.create({ index: FORBIDDEN_INDEX });

    await esClient.security.putRole({
      name: EVENTS_ROLE_NAME,
      refresh: 'wait_for',
      indices: [
        {
          names: [SESSION_EVENTS_DATA_STREAM],
          privileges: ['all'],
          allow_restricted_indices: true,
        },
      ],
    });
    await esClient.security.putUser({
      username: EVENTS_USERNAME,
      password: EVENTS_PASSWORD,
      roles: [EVENTS_ROLE_NAME],
      refresh: 'wait_for',
    });
    eventsEsClient = new Client({
      node: config.hosts.elasticsearch,
      auth: { username: EVENTS_USERNAME, password: EVENTS_PASSWORD },
      headers: KIBANA_ORIGIN_HEADERS,
      tls: { rejectUnauthorized: false },
    });

    adminCredentials = await requestAuth.getApiKey('admin');
    readOnlyCredentials = await requestAuth.getApiKeyForCustomRole(READ_ONLY_ROLE);
    otherSpaceWriteCredentials = await requestAuth.getApiKeyForCustomRole(OTHER_SPACE_WRITE_ROLE);
    defaultSpaceManageMemoryCredentials = await requestAuth.getApiKeyForCustomRole(
      DEFAULT_SPACE_MANAGE_MEMORY_ROLE
    );
    otherSpaceManageMemoryCredentials = await requestAuth.getApiKeyForCustomRole(
      OTHER_SPACE_MANAGE_MEMORY_ROLE
    );

    const adminHeaders = { ...adminCredentials.apiKeyHeader, ...API_HEADERS };
    for (const [path, id, index] of [
      [spacePath(OTHER_SPACE_ID, AI_INDEX_COLLECTION_PATH), WRITABLE_AI_INDEX_ID, WRITABLE_INDEX],
      [
        spacePath(OTHER_SPACE_ID, AI_INDEX_COLLECTION_PATH),
        DREAMING_OFF_AI_INDEX_ID,
        WRITABLE_INDEX,
      ],
      [spacePath(OTHER_SPACE_ID, AI_INDEX_COLLECTION_PATH), FORBIDDEN_AI_INDEX_ID, FORBIDDEN_INDEX],
      [AI_INDEX_COLLECTION_PATH, DEFAULT_SPACE_AI_INDEX_ID, WRITABLE_INDEX],
    ] as const) {
      const response = await apiClient.post(path, {
        headers: adminHeaders,
        responseType: 'json',
        body: registerAiIndex(id, { type: 'index', value: index }),
      });
      expect(response).toHaveStatusCode(201);
    }

    const adminInternalHeaders = { ...adminCredentials.apiKeyHeader, ...INTERNAL_API_HEADERS };
    for (const dreamingPath of [
      spacePath(OTHER_SPACE_ID, aiIndexDreamingPath(WRITABLE_AI_INDEX_ID)),
      spacePath(OTHER_SPACE_ID, aiIndexDreamingPath(FORBIDDEN_AI_INDEX_ID)),
      aiIndexDreamingPath(DEFAULT_SPACE_AI_INDEX_ID),
    ]) {
      const dreamingResponse = await apiClient.put(dreamingPath, {
        headers: adminInternalHeaders,
        responseType: 'json',
        body: DREAMING_ON_BODY,
      });
      expect(dreamingResponse).toHaveStatusCode(200);
    }
  });

  apiTest.afterAll(async ({ apiClient, kbnClient, esClient }) => {
    const cleanupErrors: unknown[] = [];

    try {
      if (eventsEsClient) {
        try {
          await eventsEsClient.indices.refresh({
            index: SESSION_EVENTS_DATA_STREAM,
            ignore_unavailable: true,
          });
          await eventsEsClient.deleteByQuery(
            {
              index: SESSION_EVENTS_DATA_STREAM,
              query: {
                bool: {
                  should: [
                    { term: { space: OTHER_SPACE_ID } },
                    { terms: { session_id: TEST_SESSION_IDS } },
                  ],
                  minimum_should_match: 1,
                },
              },
              refresh: true,
            },
            { ignore: [404] }
          );
        } catch (error) {
          cleanupErrors.push(error);
        } finally {
          try {
            await eventsEsClient.close();
          } catch (error) {
            cleanupErrors.push(error);
          }
        }
      }
      if (adminCredentials) {
        const adminHeaders = { ...adminCredentials.apiKeyHeader, ...API_HEADERS };
        const aiIndexResults = await Promise.allSettled([
          ...[WRITABLE_AI_INDEX_ID, DREAMING_OFF_AI_INDEX_ID, FORBIDDEN_AI_INDEX_ID].map((id) =>
            apiClient.delete(spacePath(OTHER_SPACE_ID, `${AI_INDEX_COLLECTION_PATH}/${id}`), {
              headers: adminHeaders,
              responseType: 'json',
            })
          ),
          apiClient.delete(`${AI_INDEX_COLLECTION_PATH}/${DEFAULT_SPACE_AI_INDEX_ID}`, {
            headers: adminHeaders,
            responseType: 'json',
          }),
        ]);
        for (const result of aiIndexResults) {
          if (result.status === 'rejected') {
            cleanupErrors.push(result.reason);
          }
        }
      }
      const resourceResults = await Promise.allSettled([
        esClient.indices.delete({ index: [WRITABLE_INDEX, FORBIDDEN_INDEX] }, { ignore: [404] }),
        esClient.security
          .deleteUser({ username: EVENTS_USERNAME }, { ignore: [404] })
          .finally(() =>
            esClient.security.deleteRole({ name: EVENTS_ROLE_NAME }, { ignore: [404] })
          ),
        ...(spaceCreated ? [kbnClient.spaces.delete(OTHER_SPACE_ID)] : []),
      ]);
      for (const result of resourceResults) {
        if (result.status === 'rejected') {
          cleanupErrors.push(result.reason);
        }
      }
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
        : new AggregateError(cleanupErrors, 'Session events teardown failed');
    }
  });

  apiTest('enforces contextEngine:write per space', async ({ apiClient }) => {
    const body = { session_id: DENIED_SESSION_ID, events: [metaEvent('evt-denied')] };

    await apiTest.step('rejects a read-only caller in the non-default space', async () => {
      const response = await apiClient.post(spacePath(OTHER_SPACE_ID, SESSION_EVENTS_SAVE_PATH), {
        headers: { ...readOnlyCredentials.apiKeyHeader, ...API_HEADERS },
        responseType: 'json',
        body,
      });

      expect(response).toHaveStatusCode(403);
    });

    await apiTest.step(
      'rejects a caller whose write privilege is scoped to another space',
      async () => {
        const response = await apiClient.post(SESSION_EVENTS_SAVE_PATH, {
          headers: { ...otherSpaceWriteCredentials.apiKeyHeader, ...API_HEADERS },
          responseType: 'json',
          body,
        });

        expect(response).toHaveStatusCode(403);
      }
    );
  });

  apiTest(
    'saves events for the caller in the non-default space without manage_memory',
    async ({ apiClient }) => {
      const response = await apiClient.post(spacePath(OTHER_SPACE_ID, SESSION_EVENTS_SAVE_PATH), {
        headers: { ...otherSpaceWriteCredentials.apiKeyHeader, ...API_HEADERS },
        responseType: 'json',
        body: {
          session_id: OWN_SESSION_ID,
          ai_index_ids: [WRITABLE_AI_INDEX_ID],
          events: [metaEvent('evt-own')],
        },
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        results: [{ id: 'evt-own', status: 'created' }],
      });
    }
  );

  apiTest(
    'resolves contextEngine:manage_memory in the request space when targeting another user',
    async ({ apiClient }) => {
      const otherUserBody = {
        session_id: MANAGED_SESSION_ID,
        user_id: TARGET_USER_ID,
        ai_index_ids: [WRITABLE_AI_INDEX_ID],
        events: [metaEvent('evt-managed')],
      };

      await apiTest.step('rejects when manage_memory is missing', async () => {
        const response = await apiClient.post(spacePath(OTHER_SPACE_ID, SESSION_EVENTS_SAVE_PATH), {
          headers: { ...otherSpaceWriteCredentials.apiKeyHeader, ...API_HEADERS },
          responseType: 'json',
          body: otherUserBody,
        });

        expect(response).toHaveStatusCode(403);
        expect(response.body).toMatchObject({
          message: expect.stringContaining('contextEngine:manage_memory'),
        });
      });

      await apiTest.step(
        'rejects when manage_memory is only granted in the default space',
        async () => {
          const response = await apiClient.post(
            spacePath(OTHER_SPACE_ID, SESSION_EVENTS_SAVE_PATH),
            {
              headers: { ...defaultSpaceManageMemoryCredentials.apiKeyHeader, ...API_HEADERS },
              responseType: 'json',
              body: otherUserBody,
            }
          );

          expect(response).toHaveStatusCode(403);
          expect(response.body).toMatchObject({
            message: expect.stringContaining('contextEngine:manage_memory'),
          });
        }
      );

      await apiTest.step('allows when manage_memory is granted in the request space', async () => {
        const response = await apiClient.post(spacePath(OTHER_SPACE_ID, SESSION_EVENTS_SAVE_PATH), {
          headers: { ...otherSpaceManageMemoryCredentials.apiKeyHeader, ...API_HEADERS },
          responseType: 'json',
          body: otherUserBody,
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({
          results: [{ id: 'evt-managed', status: 'created' }],
        });
      });
    }
  );

  apiTest(
    'filters ai_index_ids to writable AI indices with dreaming on in the request space',
    async ({ apiClient }) => {
      const headers = { ...otherSpaceWriteCredentials.apiKeyHeader, ...API_HEADERS };
      const path = spacePath(OTHER_SPACE_ID, SESSION_EVENTS_SAVE_PATH);

      const storedAiIndexIds = async (
        sessionId: string,
        eventId: string
      ): Promise<string[] | undefined> => {
        await eventsEsClient.indices.refresh({ index: SESSION_EVENTS_DATA_STREAM });
        const search = await eventsEsClient.search<{ ai_index_id?: string[] }>({
          index: SESSION_EVENTS_DATA_STREAM,
          query: {
            bool: {
              filter: [
                { term: { space: OTHER_SPACE_ID } },
                { term: { session_id: sessionId } },
                { term: { id: eventId } },
              ],
            },
          },
          size: 1,
        });
        return search.hits.hits[0]?._source?.ai_index_id;
      };

      await apiTest.step(
        'keeps only writable dreaming-enabled AI indices in the request space',
        async () => {
          const response = await apiClient.post(path, {
            headers,
            responseType: 'json',
            body: {
              session_id: MIXED_INDEX_SESSION_ID,
              ai_index_ids: [
                WRITABLE_AI_INDEX_ID,
                DREAMING_OFF_AI_INDEX_ID,
                FORBIDDEN_AI_INDEX_ID,
                DEFAULT_SPACE_AI_INDEX_ID,
              ],
              events: [metaEvent('evt-mixed')],
            },
          });

          expect(response).toHaveStatusCode(200);
          expect(response.body).toStrictEqual({
            results: [{ id: 'evt-mixed', status: 'created' }],
          });
          expect(await storedAiIndexIds(MIXED_INDEX_SESSION_ID, 'evt-mixed')).toStrictEqual([
            WRITABLE_AI_INDEX_ID,
          ]);
        }
      );

      await apiTest.step('saves untagged when every requested AI index is dropped', async () => {
        const response = await apiClient.post(path, {
          headers,
          responseType: 'json',
          body: {
            session_id: ALL_DROPPED_INDEX_SESSION_ID,
            ai_index_ids: [
              DREAMING_OFF_AI_INDEX_ID,
              FORBIDDEN_AI_INDEX_ID,
              DEFAULT_SPACE_AI_INDEX_ID,
            ],
            events: [metaEvent('evt-dropped')],
          },
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body).toStrictEqual({
          results: [{ id: 'evt-dropped', status: 'created' }],
        });
        expect(await storedAiIndexIds(ALL_DROPPED_INDEX_SESSION_ID, 'evt-dropped')).toStrictEqual(
          []
        );
      });
    }
  );
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { gunzipSync } from 'zlib';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import type { KibanaRole, RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  apiTest,
  registerAiIndex,
  testData,
  withQuery,
} from '../../../scout_agent_builder/api/fixtures';
import { optInToTelemetry, reportedEventWithin, waitForReportedEvent } from '../fixtures/telemetry';

const {
  AI_INDEX_COLLECTION_PATH,
  API_HEADERS,
  CONTEXT_ENGINE_READ,
  INTERNAL_API_HEADERS,
  SESSION_MEMORY_LIST_PATH,
  aiIndexExportPath,
} = testData;

const EXPORT_EVENT = 'context_engine_ai_index_export';
const LIST_MEMORIES_EVENT = 'context_engine_list_memories';

const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';
/** How long to wait before concluding that an event was not reported. */
const NOTHING_REPORTED_WAIT_MS = 3_000;

// Unique per run: a retried `beforeAll` runs against the same stack, where fixed names would 409.
const RUN_ID = randomUUID().slice(0, 8);
const ITEMS_INDEX = `ai-index-idx-scout-telemetry-${RUN_ID}-items`;
const ITEMS_AI_INDEX_ID = `scout-telemetry-items-${RUN_ID}`;
const UNKNOWN_AI_INDEX_ID = `scout-telemetry-unknown-${RUN_ID}`;
const SESSION_ID = `scout-telemetry-session-${RUN_ID}`;
const OTHER_USER_ID = `scout-telemetry-other-user-${RUN_ID}`;

const ITEM_DOCS = [
  { id: 'a', type: 'fact.route', title: 'Route A', content: 'First' },
  { id: 'b', type: 'fact.route', title: 'Route B', content: 'Second' },
  { id: 'c', title: 'Route C' },
];

/** `contextEngine:read` plus ES `read` on the backing index: what an export needs. */
const EXPORT_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: [ITEMS_INDEX], privileges: ['read'] }],
  },
  kibana: [CONTEXT_ENGINE_READ],
};

/** `contextEngine:read` in Kibana, but no privilege on the backing index. */
const NO_INDEX_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [CONTEXT_ENGINE_READ],
};

interface GlobalUiSettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

const now = () => new Date().toISOString();

// The server loads a test plugin to read telemetry, which only a locally started server can do.
apiTest.describe('context engine route telemetry', { tag: ['@local-stateful-classic'] }, () => {
  let adminCredentials: RoleApiCredentials;
  let exportCredentials: RoleApiCredentials;
  let noIndexCredentials: RoleApiCredentials;
  let ebtHeaders: Record<string, string>;
  let initialMemorySetting: { value: boolean | undefined } | undefined;

  const internalHeaders = ({ apiKeyHeader }: RoleApiCredentials) => ({
    ...apiKeyHeader,
    ...INTERNAL_API_HEADERS,
  });
  const publicHeaders = ({ apiKeyHeader }: RoleApiCredentials) => ({
    ...apiKeyHeader,
    ...API_HEADERS,
  });

  apiTest.beforeAll(async ({ requestAuth, kbnClient, esClient, apiClient }) => {
    adminCredentials = await requestAuth.getApiKey('admin');
    exportCredentials = await requestAuth.getApiKeyForCustomRole(EXPORT_ROLE);
    noIndexCredentials = await requestAuth.getApiKeyForCustomRole(NO_INDEX_ROLE);
    ebtHeaders = internalHeaders(adminCredentials);

    // The `ebt_helpers` Scout config set does not turn Context Engine on, so the suite does.
    const { data } = await kbnClient.request<GlobalUiSettingsResponse>({
      method: 'GET',
      path: GLOBAL_SETTINGS_PATH,
    });
    initialMemorySetting = {
      value: data.settings?.[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]?.userValue,
    };
    await kbnClient.uiSettings.update({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true });
    await kbnClient.uiSettings.updateGlobal({ [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true });
    await kbnClient.uiSettings.waitForEventualCacheRefresh();
    await optInToTelemetry(apiClient, ebtHeaders);

    await esClient.indices.create({
      index: ITEMS_INDEX,
      mappings: {
        properties: {
          id: { type: 'keyword' },
          type: { type: 'keyword' },
          title: { type: 'keyword' },
          content: { type: 'text' },
        },
      },
    });
    const registered = await apiClient.post(AI_INDEX_COLLECTION_PATH, {
      headers: publicHeaders(adminCredentials),
      responseType: 'json',
      body: registerAiIndex(ITEMS_AI_INDEX_ID, { type: 'index', value: ITEMS_INDEX }),
    });
    expect(registered).toHaveStatusCode(201);
    const { errors } = await esClient.bulk({
      refresh: true,
      operations: ITEM_DOCS.flatMap((doc) => [
        { index: { _index: ITEMS_INDEX, _id: doc.id } },
        doc,
      ]),
    });
    expect(errors).toBe(false);
  });

  apiTest.afterAll(async ({ apiClient, kbnClient, esClient }) => {
    // A step that fails must not stop the ones after it: the settings are shared by the stack.
    const cleanupErrors: unknown[] = [];
    const attempt = async (step: () => Promise<unknown>) => {
      try {
        await step();
      } catch (error) {
        cleanupErrors.push(error);
      }
    };
    await attempt(() => kbnClient.uiSettings.update({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true }));
    await attempt(() =>
      apiClient.delete(`${AI_INDEX_COLLECTION_PATH}/${ITEMS_AI_INDEX_ID}`, {
        headers: publicHeaders(adminCredentials),
        responseType: 'json',
      })
    );
    await attempt(() => esClient.indices.delete({ index: ITEMS_INDEX }, { ignore: [404] }));
    await attempt(() => kbnClient.uiSettings.unset(CONTEXT_ENGINE_ENABLED_SETTING_ID));
    if (initialMemorySetting) {
      const { value } = initialMemorySetting;
      await attempt(() =>
        value === undefined
          ? kbnClient.request({
              method: 'DELETE',
              path: `${GLOBAL_SETTINGS_PATH}/${CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID}`,
            })
          : kbnClient.uiSettings.updateGlobal({ [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: value })
      );
    }
    await attempt(() => kbnClient.uiSettings.waitForEventualCacheRefresh());
    expect(cleanupErrors).toStrictEqual([]);
  });

  apiTest(
    'reports a whole export, with the items and the bytes it wrote',
    async ({ apiClient }) => {
      const fromTimestamp = now();
      const response = await apiClient.get(aiIndexExportPath(ITEMS_AI_INDEX_ID), {
        headers: internalHeaders(exportCredentials),
        responseType: 'buffer',
      });
      expect(response).toHaveStatusCode(200);
      const file = response.body as Buffer;
      const lines = gunzipSync(file).toString('utf8').trimEnd().split('\n');
      expect(JSON.parse(lines[lines.length - 1])).toStrictEqual({
        end: { items: ITEM_DOCS.length },
      });

      const { total_ms: totalMs, ...event } = await waitForReportedEvent(apiClient, ebtHeaders, {
        eventType: EXPORT_EVENT,
        fromTimestamp,
        properties: { ai_index_id: ITEMS_AI_INDEX_ID },
      });

      // Every property of the event: what it does not list is not reported.
      expect(event).toStrictEqual({
        ai_index_id: ITEMS_AI_INDEX_ID,
        managed: false,
        outcome: 'success',
        items_written: ITEM_DOCS.length,
        bytes_written: file.length,
      });
      expect(totalMs).toBeGreaterThanOrEqual(0);
    }
  );

  apiTest(
    'reports an export that fails before it answers as a failure, with the error type',
    async ({ apiClient }) => {
      const fromTimestamp = now();
      const unknown = await apiClient.get(aiIndexExportPath(UNKNOWN_AI_INDEX_ID), {
        headers: internalHeaders(exportCredentials),
        responseType: 'json',
      });
      expect(unknown).toHaveStatusCode(404);
      const notReadable = await apiClient.get(aiIndexExportPath(ITEMS_AI_INDEX_ID), {
        headers: internalHeaders(noIndexCredentials),
        responseType: 'json',
      });
      expect(notReadable).toHaveStatusCode(403);

      const { total_ms: unknownMs, ...unknownEvent } = await waitForReportedEvent(
        apiClient,
        ebtHeaders,
        {
          eventType: EXPORT_EVENT,
          fromTimestamp,
          properties: { ai_index_id: UNKNOWN_AI_INDEX_ID },
        }
      );
      expect(unknownEvent).toStrictEqual({
        ai_index_id: UNKNOWN_AI_INDEX_ID,
        outcome: 'failure',
        error_type: 'AiIndexNotFoundError',
      });
      expect(unknownMs).toBeGreaterThanOrEqual(0);

      const { total_ms: notReadableMs, ...notReadableEvent } = await waitForReportedEvent(
        apiClient,
        ebtHeaders,
        {
          eventType: EXPORT_EVENT,
          fromTimestamp,
          properties: { ai_index_id: ITEMS_AI_INDEX_ID, outcome: 'failure' },
        }
      );
      // Elasticsearch refuses the read of the backing index, so the error is its response error.
      expect(notReadableEvent).toStrictEqual({
        ai_index_id: ITEMS_AI_INDEX_ID,
        outcome: 'failure',
        error_type: 'ResponseError',
      });
      expect(notReadableMs).toBeGreaterThanOrEqual(0);
    }
  );

  apiTest(
    'reports a memory list with how many memories it returned, and not the session it was for',
    async ({ apiClient }) => {
      const fromTimestamp = now();
      const response = await apiClient.get(
        withQuery(SESSION_MEMORY_LIST_PATH, { session_id: SESSION_ID }),
        { headers: publicHeaders(exportCredentials), responseType: 'json' }
      );
      expect(response).toHaveStatusCode(200);
      const listed: unknown[] = response.body.memories;

      const { total_ms: totalMs, ...event } = await waitForReportedEvent(apiClient, ebtHeaders, {
        eventType: LIST_MEMORIES_EVENT,
        fromTimestamp,
        properties: { session_scoped: true, outcome: 'success' },
      });

      expect(event).toStrictEqual({
        outcome: 'success',
        session_scoped: true,
        memories_returned: listed.length,
        limit_reached: false,
      });
      expect(totalMs).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(event)).not.toContain(SESSION_ID);
    }
  );

  apiTest(
    'reports a refused memory list as a failure, with the error type',
    async ({ apiClient }) => {
      const fromTimestamp = now();
      const response = await apiClient.get(
        withQuery(SESSION_MEMORY_LIST_PATH, { user_id: OTHER_USER_ID }),
        { headers: publicHeaders(exportCredentials), responseType: 'json' }
      );
      expect(response).toHaveStatusCode(403);

      const { total_ms: totalMs, ...event } = await waitForReportedEvent(apiClient, ebtHeaders, {
        eventType: LIST_MEMORIES_EVENT,
        fromTimestamp,
        properties: { session_scoped: false, outcome: 'failure' },
      });

      expect(event).toStrictEqual({
        outcome: 'failure',
        session_scoped: false,
        error_type: 'Forbidden',
      });
      expect(totalMs).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(event)).not.toContain(OTHER_USER_ID);
    }
  );

  // Last: it turns Context Engine off for the space, and `afterAll` puts the setting back.
  apiTest(
    'reports nothing while Context Engine is turned off',
    async ({ apiClient, kbnClient }) => {
      await kbnClient.uiSettings.update({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: false });
      await kbnClient.uiSettings.waitForEventualCacheRefresh();

      const fromTimestamp = now();
      const exported = await apiClient.get(aiIndexExportPath(ITEMS_AI_INDEX_ID), {
        headers: internalHeaders(exportCredentials),
        responseType: 'json',
      });
      expect(exported).toHaveStatusCode(404);
      const listed = await apiClient.get(SESSION_MEMORY_LIST_PATH, {
        headers: publicHeaders(exportCredentials),
        responseType: 'json',
      });
      expect(listed).toHaveStatusCode(404);

      const exportEvent = await reportedEventWithin(
        apiClient,
        ebtHeaders,
        { eventType: EXPORT_EVENT, fromTimestamp, properties: { ai_index_id: ITEMS_AI_INDEX_ID } },
        NOTHING_REPORTED_WAIT_MS
      );
      expect(exportEvent).toBeUndefined();
      const listEvent = await reportedEventWithin(
        apiClient,
        ebtHeaders,
        { eventType: LIST_MEMORIES_EVENT, fromTimestamp },
        NOTHING_REPORTED_WAIT_MS
      );
      expect(listEvent).toBeUndefined();
    }
  );
});

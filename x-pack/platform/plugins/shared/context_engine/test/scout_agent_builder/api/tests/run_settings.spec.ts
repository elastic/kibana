/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { KibanaRole, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, testData } from '../fixtures';

const { AI_INDEX_COLLECTION_PATH, API_HEADERS, CONTEXT_ENGINE_ALL, INTERNAL_API_HEADERS } =
  testData;

const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';

interface GlobalUiSettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

const AI_INDEX_ID = 'scout_run_settings_ai_index';
const DEST = 'ai-index-ds-scout-run-settings';
const aiIndexPath = `${AI_INDEX_COLLECTION_PATH}/${AI_INDEX_ID}`;
const runSettingsPath = testData.aiIndexRunSettingsPath(AI_INDEX_ID);

/** Context Engine read and write, and nothing on Workflows. */
const NO_WORKFLOWS_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [CONTEXT_ENGINE_ALL],
};

apiTest.describe('context engine run settings API', { tag: tags.stateful.classic }, () => {
  let admin: RoleApiCredentials;
  let noWorkflows: RoleApiCredentials;
  let initialMemorySetting: { value: boolean | undefined } | undefined;

  apiTest.beforeAll(async ({ apiClient, esClient, kbnClient, requestAuth }) => {
    admin = await requestAuth.getApiKey('admin');
    noWorkflows = await requestAuth.getApiKeyForCustomRole(NO_WORKFLOWS_ROLE);
    const { data } = await kbnClient.request<GlobalUiSettingsResponse>({
      method: 'GET',
      path: GLOBAL_SETTINGS_PATH,
    });
    initialMemorySetting = {
      value: data.settings?.[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]?.userValue,
    };
    await kbnClient.uiSettings.updateGlobal({ [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true });
    await kbnClient.uiSettings.waitForEventualCacheRefresh();
    await esClient.indices.createDataStream({ name: DEST }, { ignore: [400] });
    await apiClient.delete(aiIndexPath, {
      headers: { ...admin.apiKeyHeader, ...API_HEADERS },
      responseType: 'json',
    });
    const created = await apiClient.post(AI_INDEX_COLLECTION_PATH, {
      headers: { ...admin.apiKeyHeader, ...API_HEADERS },
      responseType: 'json',
      body: {
        id: AI_INDEX_ID,
        dest: { type: 'data_stream', value: DEST },
        automations: [],
        sources: [],
      },
    });
    expect(created).toHaveStatusCode(201);
  });

  apiTest.afterAll(async ({ apiClient, esClient, kbnClient }) => {
    await apiClient.delete(aiIndexPath, {
      headers: { ...admin.apiKeyHeader, ...API_HEADERS },
      responseType: 'json',
    });
    await esClient.indices.deleteDataStream({ name: DEST }, { ignore: [404] });
    // Leave the global memory setting as it was, for the suites that share the deployment.
    if (initialMemorySetting?.value === undefined) {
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
  });

  const internal = () => ({ ...admin.apiKeyHeader, ...INTERNAL_API_HEADERS });

  apiTest('reads the budget, knobs, pause state and automations', async ({ apiClient }) => {
    const response = await apiClient.get(runSettingsPath, {
      headers: internal(),
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toMatchObject({
      pause: { paused: false },
      dreaming_status: 'not_set_up',
      memory_enabled: true,
      knobs: {
        learn_every: { available: 'disabled' },
        analyze_feedback_every: { available: 'hidden' },
      },
    });
    expect(Array.isArray(response.body.workflows)).toBe(true);
  });

  apiTest(
    'stores only the budget on an index that never set dreaming up',
    async ({ apiClient }) => {
      const response = await apiClient.put(runSettingsPath, {
        headers: internal(),
        responseType: 'json',
        body: { budget: 'heavy' },
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({ budget: 'heavy', warnings: [] });
      expect(response.body.workflows).toStrictEqual([]);
      const dreaming = await apiClient.get(testData.aiIndexDreamingPath(AI_INDEX_ID), {
        headers: internal(),
        responseType: 'json',
      });
      expect(dreaming.body).toStrictEqual({ dreaming: { enabled: false }, workflow_ids: [] });
    }
  );

  apiTest(
    'lists what a tier would overwrite with dry_run, and changes nothing',
    async ({ apiClient }) => {
      const before = await apiClient.get(runSettingsPath, {
        headers: internal(),
        responseType: 'json',
      });
      const response = await apiClient.put(`${runSettingsPath}?dry_run=true`, {
        headers: internal(),
        responseType: 'json',
        body: { budget: 'light' },
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({ overwrites: [] });
      const after = await apiClient.get(runSettingsPath, {
        headers: internal(),
        responseType: 'json',
      });
      expect(after.body.budget).toBe(before.body.budget);
    }
  );

  apiTest('rejects a setting before dreaming is set up', async ({ apiClient }) => {
    const response = await apiClient.put(runSettingsPath, {
      headers: internal(),
      responseType: 'json',
      body: { knobs: { learn_every: '6h' } },
    });

    expect(response).toHaveStatusCode(400);
  });

  apiTest('records who paused and who resumed', async ({ apiClient }) => {
    const paused = await apiClient.post(`${runSettingsPath}/_pause`, {
      headers: internal(),
      responseType: 'json',
    });
    expect(paused).toHaveStatusCode(200);
    expect(paused.body.pause.paused).toBe(true);
    expect(typeof paused.body.pause.paused_by).toBe('string');
    expect(typeof paused.body.pause.paused_at).toBe('string');

    const resumed = await apiClient.post(`${runSettingsPath}/_resume`, {
      headers: internal(),
      responseType: 'json',
    });
    expect(resumed).toHaveStatusCode(200);
    expect(resumed.body.pause.paused).toBe(false);
    expect(resumed.body.pause.paused_by).toBe(paused.body.pause.paused_by);
    expect(typeof resumed.body.pause.resumed_by).toBe('string');
  });

  apiTest(
    'turns every change away without the Workflows update privilege',
    async ({ apiClient }) => {
      const headers = { ...noWorkflows.apiKeyHeader, ...INTERNAL_API_HEADERS };
      const before = await apiClient.get(runSettingsPath, {
        headers: internal(),
        responseType: 'json',
      });

      for (const response of [
        await apiClient.put(runSettingsPath, {
          headers,
          responseType: 'json',
          body: { budget: 'light' },
        }),
        await apiClient.post(`${runSettingsPath}/_pause`, { headers, responseType: 'json' }),
        await apiClient.post(`${runSettingsPath}/_resume`, { headers, responseType: 'json' }),
        await apiClient.put(`${runSettingsPath}/workflows/any`, {
          headers,
          responseType: 'json',
          body: { interval: '6h' },
        }),
      ]) {
        expect(response).toHaveStatusCode(403);
      }

      const after = await apiClient.get(runSettingsPath, {
        headers: internal(),
        responseType: 'json',
      });
      expect(after.body.budget).toBe(before.body.budget);
      expect(after.body.pause).toStrictEqual(before.body.pause);
    }
  );
});

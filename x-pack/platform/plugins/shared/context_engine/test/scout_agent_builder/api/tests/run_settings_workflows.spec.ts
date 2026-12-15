/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, testData } from '../fixtures';

const { AI_INDEX_COLLECTION_PATH, API_HEADERS, INTERNAL_API_HEADERS } = testData;

const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';

interface GlobalUiSettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

const AI_INDEX_ID = 'scout_run_settings_workflows';
const DEST = 'ai-index-ds-scout-run-settings-workflows';
const aiIndexPath = `${AI_INDEX_COLLECTION_PATH}/${AI_INDEX_ID}`;
const runSettingsPath = testData.aiIndexRunSettingsPath(AI_INDEX_ID);
const dreamingPath = testData.aiIndexDreamingPath(AI_INDEX_ID);

const DREAMING = {
  enabled: true,
  facts: [{ type: 'preference' }],
  entities: { nodes: [{ type: 'customer' }] },
  relationships: [{ type: 'uses' }],
};

interface Row {
  kind?: string;
  interval?: string;
  enabled: boolean;
  edited: boolean;
}

/**
 * Needs Workflows available in the test Kibana: the run settings API reads the installed
 * workflows back, so every step here checks what the workflows hold and not what was stored.
 */
apiTest.describe(
  'context engine run settings with workflows',
  { tag: tags.stateful.classic },
  () => {
    let admin: RoleApiCredentials;
    let initialMemorySetting: { value: boolean | undefined } | undefined;

    const internal = (credentials: RoleApiCredentials = admin) => ({
      ...credentials.apiKeyHeader,
      ...INTERNAL_API_HEADERS,
    });

    apiTest.beforeAll(async ({ apiClient, esClient, kbnClient, requestAuth }) => {
      admin = await requestAuth.getApiKey('admin');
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
      await apiClient.delete(`${aiIndexPath}?delete_automations=true`, {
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

    const getSettings = async (apiClient: any, credentials?: RoleApiCredentials) => {
      const response = await apiClient.get(runSettingsPath, {
        headers: internal(credentials),
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body;
    };
    const putSettings = async (apiClient: any, body: unknown, credentials?: RoleApiCredentials) => {
      const response = await apiClient.put(runSettingsPath, {
        headers: internal(credentials),
        responseType: 'json',
        body,
      });
      expect(response).toHaveStatusCode(200);
      return response.body;
    };
    /** Sets dreaming up on the Normal tier when a scenario starts without it, so no scenario relies on another. */
    const ensureDreaming = async (apiClient: any) => {
      const current = await apiClient.get(dreamingPath, {
        headers: internal(),
        responseType: 'json',
      });
      if (current.body.dreaming.facts?.length > 0 && current.body.dreaming.enabled) {
        return;
      }
      await putSettings(apiClient, { budget: 'normal' });
      const response = await apiClient.put(dreamingPath, {
        headers: internal(),
        responseType: 'json',
        body: DREAMING,
      });
      expect(response).toHaveStatusCode(200);
    };
    const rowOf = (rows: Row[], kind: string) => rows.find((row) => row.kind === kind);

    apiTest(
      'lands the first dreaming setup on the stored tier (R4.ac2, R1.ac2)',
      async ({ apiClient }) => {
        // Start from not set up, whatever ran before.
        await apiClient.put(dreamingPath, {
          headers: internal(),
          responseType: 'json',
          body: { enabled: false },
        });
        await putSettings(apiClient, { budget: 'heavy' });
        const response = await apiClient.put(dreamingPath, {
          headers: internal(),
          responseType: 'json',
          body: DREAMING,
        });
        expect(response).toHaveStatusCode(200);
        expect(response.body.dreaming).toMatchObject({
          schedule: { interval: '6h' },
          maintenance: {
            enabled: true,
            schedule: { interval: '6h' },
            neighbors: 10,
            sweep_size: 500,
          },
        });

        const settings = await getSettings(apiClient);
        expect(settings.budget).toBe('heavy');
        for (const kind of ['dreaming', 'transcript_dreaming', 'relationships', 'tidy_up']) {
          expect(rowOf(settings.workflows, kind)).toMatchObject({ interval: '6h', enabled: true });
        }
      }
    );

    apiTest('writes each tier onto the workflows (R1.ac2, R11.ac2)', async ({ apiClient }) => {
      await ensureDreaming(apiClient);
      const expected: Record<string, { learn: string; tidy: string | undefined }> = {
        light: { learn: '48h', tidy: undefined },
        normal: { learn: '24h', tidy: '24h' },
        heavy: { learn: '6h', tidy: '6h' },
      };
      for (const [tier, { learn, tidy }] of Object.entries(expected)) {
        const settings = await putSettings(apiClient, { budget: tier });
        expect(settings.budget).toBe(tier);
        expect(rowOf(settings.workflows, 'dreaming')?.interval).toBe(learn);
        expect(rowOf(settings.workflows, 'transcript_dreaming')?.interval).toBe(learn);
        expect(rowOf(settings.workflows, 'tidy_up')?.interval).toBe(tidy);
      }
    });

    apiTest(
      'reads a row schedule change as Mixed and Custom (R10.ac2, R19.ac2)',
      async ({ apiClient }) => {
        await ensureDreaming(apiClient);
        await putSettings(apiClient, { budget: 'normal' });
        const transcript = (await getSettings(apiClient)).workflows.find(
          (row: Row & { workflow_id: string }) => row.kind === 'transcript_dreaming'
        );
        const response = await apiClient.put(
          `${runSettingsPath}/workflows/${transcript.workflow_id}`,
          {
            headers: internal(),
            responseType: 'json',
            body: { interval: '12h' },
          }
        );
        expect(response).toHaveStatusCode(200);

        const settings = response.body;
        expect(settings.budget).toBe('custom');
        expect(settings.based_on).toBe('normal');
        expect(settings.knobs.learn_every.value).toBe('mixed');
        expect(rowOf(settings.workflows, 'transcript_dreaming')).toMatchObject({
          interval: '12h',
          edited: true,
        });
        expect(rowOf(settings.workflows, 'dreaming')?.interval).toBe('24h');

        const dryRun = await apiClient.put(`${runSettingsPath}?dry_run=true`, {
          headers: internal(),
          responseType: 'json',
          body: { budget: 'normal' },
        });
        expect(dryRun.body.overwrites).toStrictEqual([
          { knob: 'learn_every', now: 'Mixed (12h, 24h)', after: '24h' },
        ]);
      }
    );

    apiTest(
      'reads a knob write and the deprecated field write identically (R21.ac3, R3.ac2)',
      async ({ apiClient }) => {
        await ensureDreaming(apiClient);
        await putSettings(apiClient, { budget: 'normal' });
        await putSettings(apiClient, { knobs: { learn_every: '3h' } });
        const byKnob = (await getSettings(apiClient)).workflows.map(({ kind, interval }: Row) => ({
          kind,
          interval,
        }));

        await putSettings(apiClient, { budget: 'normal' });
        const current = (
          await apiClient.get(dreamingPath, { headers: internal(), responseType: 'json' })
        ).body.dreaming;
        const response = await apiClient.put(dreamingPath, {
          headers: internal(),
          responseType: 'json',
          body: { ...current, schedule: { interval: '3h' } },
        });
        expect(response).toHaveStatusCode(200);
        const byField = (await getSettings(apiClient)).workflows.map(({ kind, interval }: Row) => ({
          kind,
          interval,
        }));

        expect(byField).toStrictEqual(byKnob);
      }
    );

    apiTest(
      'keeps tidy up off through a pause and a resume (R-g1-2.ac2)',
      async ({ apiClient }) => {
        await ensureDreaming(apiClient);
        await putSettings(apiClient, { budget: 'normal' });
        await putSettings(apiClient, { knobs: { tidy_up: { enabled: false } } });
        const paused = await apiClient.post(`${runSettingsPath}/_pause`, {
          headers: internal(),
          responseType: 'json',
        });
        expect(paused).toHaveStatusCode(200);
        expect(paused.body.status).toBe('paused');
        expect(Object.keys(paused.body.pause)).toContain('paused_at');

        const resumed = await apiClient.post(`${runSettingsPath}/_resume`, {
          headers: internal(),
          responseType: 'json',
        });
        expect(resumed).toHaveStatusCode(200);
        expect(rowOf(resumed.body.workflows, 'tidy_up')).toBeUndefined();
        expect(rowOf(resumed.body.workflows, 'dreaming')?.enabled).toBe(true);
      }
    );

    apiTest(
      'resumes all after an automation was disabled outside the page (R24.ac1)',
      async ({ apiClient }) => {
        await ensureDreaming(apiClient);
        await putSettings(apiClient, { budget: 'normal' });
        const transcript = (await getSettings(apiClient)).workflows.find(
          (row: Row & { workflow_id: string }) => row.kind === 'transcript_dreaming'
        );
        const disabled = await apiClient.put(`api/workflows/workflow/${transcript.workflow_id}`, {
          headers: { ...admin.apiKeyHeader, ...API_HEADERS },
          responseType: 'json',
          body: { enabled: false },
        });
        expect(disabled).toHaveStatusCode(200);

        const partly = await getSettings(apiClient);
        expect(partly.status).toBe('partly_paused');
        expect(partly.budget).toBe('custom');
        expect(partly.paused_automations).toHaveLength(1);

        const resumed = await apiClient.post(`${runSettingsPath}/_resume`, {
          headers: internal(),
          responseType: 'json',
        });
        expect(resumed).toHaveStatusCode(200);
        expect(resumed.body.status).toBe('active');
        expect(resumed.body.budget).toBe('normal');
        expect(rowOf(resumed.body.workflows, 'transcript_dreaming')?.enabled).toBe(true);
      }
    );

    apiTest(
      'installs what is turned on while paused disabled, and resume enables it (R25.ac1, R17.ac2)',
      async ({ apiClient }) => {
        await ensureDreaming(apiClient);
        await putSettings(apiClient, { knobs: { link_relationships: false } });
        await apiClient.post(`${runSettingsPath}/_pause`, {
          headers: internal(),
          responseType: 'json',
        });

        const turnedOn = await putSettings(apiClient, { knobs: { link_relationships: true } });
        expect(rowOf(turnedOn.workflows, 'relationships')?.enabled).toBe(false);
        expect(turnedOn.status).toBe('paused');

        const resumed = await apiClient.post(`${runSettingsPath}/_resume`, {
          headers: internal(),
          responseType: 'json',
        });
        expect(rowOf(resumed.body.workflows, 'relationships')?.enabled).toBe(true);
      }
    );

    apiTest(
      'removes the dreaming workflows with dreaming.enabled=false and restores them (R-g1-3.ac1, R22.ac2)',
      async ({ apiClient }) => {
        await ensureDreaming(apiClient);
        await putSettings(apiClient, { budget: 'normal' });
        const current = (
          await apiClient.get(dreamingPath, { headers: internal(), responseType: 'json' })
        ).body.dreaming;

        const off = await apiClient.put(dreamingPath, {
          headers: internal(),
          responseType: 'json',
          body: { ...current, enabled: false },
        });
        expect(off.body.workflow_ids).toStrictEqual([]);
        const offSettings = await getSettings(apiClient);
        expect(offSettings.workflows).toStrictEqual([]);

        const on = await apiClient.put(dreamingPath, {
          headers: internal(),
          responseType: 'json',
          body: { ...current, enabled: true },
        });
        expect(on.body.workflow_ids).toHaveLength(3);
        const onSettings = await getSettings(apiClient);
        expect(rowOf(onSettings.workflows, 'tidy_up')).toBeDefined();
        expect(rowOf(onSettings.workflows, 'relationships')).toBeDefined();
      }
    );

    apiTest(
      'keeps a feedback analysis write while paused disabled, and reads the intent (R18.ac1)',
      async ({ apiClient, kbnClient }) => {
        await ensureDreaming(apiClient);
        const feedbackPath = `internal/context_engine/ai_index/${AI_INDEX_ID}/feedback_analysis`;
        const putFeedback = (body: unknown) =>
          apiClient.put(feedbackPath, { headers: internal(), responseType: 'json', body });

        // Feedback analysis is scheduled through workflows management. Only an environment that
        // does not run that plugin is skipped; anywhere else the workflow has to be installed, so
        // a scheduling regression fails here and is not read as an unsupported environment.
        const { data: status } = await kbnClient.request<{
          status?: { plugins?: Record<string, unknown> };
        }>({ method: 'GET', path: '/api/status' });
        const plugins = status.status?.plugins;
        apiTest.skip(
          plugins !== undefined && !('workflowsManagement' in plugins),
          'Workflows management is not available in this environment, so feedback analysis cannot be scheduled.'
        );

        const probe = await putFeedback({ enabled: true, schedule: { interval: '12h' } });
        expect(probe).toHaveStatusCode(200);
        expect(rowOf((await getSettings(apiClient)).workflows, 'feedback_analysis')).toBeDefined();
        await putFeedback({ enabled: false });

        await apiClient.post(`${runSettingsPath}/_pause`, {
          headers: internal(),
          responseType: 'json',
        });
        const feedback = await putFeedback({ enabled: true, schedule: { interval: '12h' } });
        expect(feedback).toHaveStatusCode(200);

        const publicGet = await apiClient.get(aiIndexPath, {
          headers: { ...admin.apiKeyHeader, ...API_HEADERS },
          responseType: 'json',
        });
        expect(publicGet.body.feedback_analysis.enabled).toBe(true);
        const settings = await getSettings(apiClient);
        expect(rowOf(settings.workflows, 'feedback_analysis')?.enabled).toBe(false);

        const resumed = await apiClient.post(`${runSettingsPath}/_resume`, {
          headers: internal(),
          responseType: 'json',
        });
        expect(rowOf(resumed.body.workflows, 'feedback_analysis')?.enabled).toBe(true);
      }
    );
  }
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { Client } from '@elastic/elasticsearch';
import { parse } from 'yaml';
import type { RecallResult } from '@kbn/context-engine-common';
import { createLlmProxy, createToolCallMessage, type LlmProxy } from '@kbn/ftr-llm-proxy';
import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { ApiClientFixture, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { describeIncompleteDelete } from '../../../../scripts/memory_smoke/cleanup';
import { createMemorySmokeScenario } from '../../../../scripts/memory_smoke/scenario';
import type { FlowSend, MemorySmokeFlow } from '../../../../scripts/memory_smoke/flow';
import { createMemorySmokeFlow } from '../../../../scripts/memory_smoke/flow';
import { apiTest } from '../fixtures';

const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';
const KIBANA_ORIGIN_HEADERS = { 'x-elastic-product-origin': 'kibana' };
const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';
const OCCURRED_AT = '2023-01-08T10:00:00.000Z';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Value of CONTEXT_ENGINE_DREAMING_WORKFLOW_ID; `@kbn/workflows/managed` loads YAML that Playwright cannot import.
const DREAMING_WORKFLOW_ID = 'system-context-engine-dreaming';
const STRUCTURED_OUTPUT_TOOL = 'extract_structured_response';

const MODEL_WARM_UP_TIMEOUT_MS = 5 * 60_000;
const MODEL_WARM_UP_INTERVAL_MS = 5_000;
const STORED_MEMORY_TIMEOUT_MS = 60_000;
const DREAMING_INTERCEPTOR_TIMEOUT_MS = 30_000;
const RECALL_TIMEOUT_MS = 180_000;
const RECALL_INTERVAL_MS = 3_000;
const SLACK_MS = 60_000;
const TEST_TIMEOUT_MS =
  STORED_MEMORY_TIMEOUT_MS + DREAMING_INTERCEPTOR_TIMEOUT_MS + RECALL_TIMEOUT_MS + SLACK_MS;
const INSTALL_RUN_TIMEOUT_MS = 90_000;
const INSTALL_RUN_APPEAR_MS = 30_000;
const WORKFLOW_DELETED_TIMEOUT_MS = 30_000;
const TEARDOWN_TIMEOUT_MS = 3 * 60_000;
const HOOK_TIMEOUT_MS = MODEL_WARM_UP_TIMEOUT_MS + INSTALL_RUN_TIMEOUT_MS + 2 * 60_000;

interface GlobalUiSettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

interface StoredSessionMemory {
  id: string;
  user_id: string;
  session_id: string;
  space: string;
  ai_index_id: string[];
  content: string;
  occurred_at?: string;
}

interface MappingProperty {
  fields?: { semantic?: { inference_id?: string } };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const createScoutSend =
  (apiClient: ApiClientFixture, authHeaders: Record<string, string>): FlowSend =>
  async ({ method, path, headers, body }) => {
    const options = {
      headers: { ...authHeaders, ...headers },
      responseType: 'json' as const,
      ...(body ? { body } : {}),
    };
    const response =
      method === 'GET'
        ? await apiClient.get(path, options)
        : method === 'POST'
          ? await apiClient.post(path, options)
          : method === 'PUT'
            ? await apiClient.put(path, options)
            : await apiClient.delete(path, options);
    return { status: response.statusCode, body: response.body, headers: response.headers };
  };

const messagesText = (requestBody: { messages: unknown[] }): string =>
  JSON.stringify(requestBody.messages);

apiTest.describe(
  'context engine memory: remember, dream, recall',
  { tag: tags.stateful.classic },
  () => {
    const scenario = createMemorySmokeScenario();
    const roleName = `ce-scout-memory-smoke-${scenario.runId}`;
    const username = roleName;
    const password = `scout-smoke-${randomUUID()}`;

    let initialMemorySetting: { value: boolean | undefined } | undefined;
    let restrictedClient: Client | undefined;
    let adminCredentials: RoleApiCredentials;
    let flow: MemorySmokeFlow;
    let llmProxy: LlmProxy | undefined;
    let connectorId: string | undefined;
    let profileUid: string;
    let workflowIds: string[] = [];
    let rememberId: string | undefined;
    let aiIndexRegistered = false;

    apiTest.beforeAll(async ({ requestAuth, kbnClient, esClient, apiClient, config, log }) => {
      apiTest.setTimeout(HOOK_TIMEOUT_MS);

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

      await esClient.security.putRole({
        name: roleName,
        refresh: 'wait_for',
        indices: [
          {
            names: [SESSION_MEMORY_DATA_STREAM],
            privileges: ['read', 'delete', 'view_index_metadata', 'maintenance'],
            allow_restricted_indices: true,
          },
        ],
      });
      await esClient.security.putUser({
        username,
        password,
        roles: [roleName],
        refresh: 'wait_for',
      });
      restrictedClient = new Client({
        node: config.hosts.elasticsearch,
        auth: { username, password },
        headers: KIBANA_ORIGIN_HEADERS,
        tls: { rejectUnauthorized: false },
      });

      adminCredentials = await requestAuth.getApiKey('admin');
      const { api_keys: apiKeys } = await esClient.security.getApiKey({
        id: adminCredentials.apiKey.id,
        with_profile_uid: true,
      });
      const uid = apiKeys[0]?.profile_uid;
      expect(uid).toBeDefined();
      profileUid = uid as string;

      flow = createMemorySmokeFlow({
        send: createScoutSend(apiClient, adminCredentials.apiKeyHeader),
      });

      llmProxy = await createLlmProxy(log);
      const connector = await kbnClient.request<{ id: string }>({
        method: 'POST',
        path: '/api/actions/connector',
        headers: { 'kbn-xsrf': 'scout-context-engine-memory' },
        body: {
          name: `memory-smoke-llm-proxy-${scenario.runId}`,
          config: {
            apiProvider: 'OpenAI',
            apiUrl: `http://localhost:${llmProxy.getPort()}`,
            defaultModel: 'gpt-4',
          },
          secrets: { apiKey: 'myApiKey' },
          connector_type_id: '.gen-ai',
        },
      });
      connectorId = connector.data.id;

      await esClient.indices.create({ index: scenario.backingIndex });

      // The session memory write runs in the background and only logs a failure, so a write that
      // lands while the default model is still downloading would be lost silently.
      const mapping = await esClient.indices.getMapping({ index: scenario.backingIndex });
      const contentMapping = mapping[scenario.backingIndex]?.mappings?.properties?.content as
        | MappingProperty
        | undefined;
      const inferenceId = contentMapping?.fields?.semantic?.inference_id;
      expect(inferenceId).toBeDefined();
      const warmUpDeadline = Date.now() + MODEL_WARM_UP_TIMEOUT_MS;
      for (;;) {
        try {
          await esClient.inference.inference({
            inference_id: inferenceId as string,
            input: 'warm up',
          });
          break;
        } catch (error) {
          const retryable = errorMessage(error).includes('download task is currently running');
          if (!retryable || Date.now() > warmUpDeadline) {
            throw error;
          }
          await sleep(MODEL_WARM_UP_INTERVAL_MS);
        }
      }

      const registered = await flow.registerAiIndex(scenario.aiIndexId, scenario.backingIndex);
      expect(registered.status).toBe(201);
      aiIndexRegistered = true;

      const dreaming = await flow.putDreaming(
        scenario.aiIndexId,
        scenario.dreamingConfig(connectorId)
      );
      expect(dreaming.status).toBe(200);
      const current = await flow.getDreaming(scenario.aiIndexId);
      expect(current.status).toBe(200);
      expect(current.body.dreaming.enabled).toBe(true);
      expect(current.body.workflow_ids.length).toBeGreaterThan(0);
      workflowIds = current.body.workflow_ids;

      const dreamingWorkflowId = workflowIds.find((id) =>
        id.startsWith(`${DREAMING_WORKFLOW_ID}-`)
      );
      expect(dreamingWorkflowId).toBeDefined();
      await flow.waitUntilDreamingSettled({
        workflowId: dreamingWorkflowId as string,
        timeoutMs: INSTALL_RUN_TIMEOUT_MS,
        appearMs: INSTALL_RUN_APPEAR_MS,
      });
    });

    apiTest.afterAll(async ({ kbnClient, esClient }) => {
      apiTest.setTimeout(TEARDOWN_TIMEOUT_MS);
      const cleanupErrors: unknown[] = [];
      const attempt = async (step: () => Promise<unknown>) => {
        try {
          await step();
        } catch (error) {
          cleanupErrors.push(error);
        }
      };

      if (flow && rememberId) {
        const id = rememberId;
        await attempt(() => flow.forget([{ source: 'session_memory', id }]));
      }
      if (restrictedClient) {
        const client = restrictedClient;
        // The tombstone from `_forget` is not searchable until the stream is refreshed.
        await attempt(() =>
          client.indices.refresh({ index: SESSION_MEMORY_DATA_STREAM }, { ignore: [404] })
        );
        await attempt(async () => {
          const outcome = await client.deleteByQuery(
            {
              index: SESSION_MEMORY_DATA_STREAM,
              query: { term: { session_id: scenario.sessionId } },
              refresh: true,
            },
            { ignore: [404] }
          );
          expect(describeIncompleteDelete(outcome)).toBeUndefined();
        });
      }
      if (aiIndexRegistered) {
        await attempt(async () => {
          const deleted = await flow.deleteAiIndex(scenario.aiIndexId, {
            deleteKnowledgeIndicators: true,
            deleteAutomations: true,
          });
          expect([200, 404]).toContain(deleted.status);
          if (deleted.status === 200) {
            expect((deleted.body as { errors?: string[] }).errors).toStrictEqual([]);
          }
        });
        await attempt(async () => {
          const deadline = Date.now() + WORKFLOW_DELETED_TIMEOUT_MS;
          for (const workflowId of workflowIds) {
            let status = (await flow.getWorkflow(workflowId)).status;
            while (status !== 404 && Date.now() < deadline) {
              await sleep(1_000);
              status = (await flow.getWorkflow(workflowId)).status;
            }
            expect(status).toBe(404);
          }
        });
      }
      await attempt(() =>
        esClient.indices.delete({ index: scenario.backingIndex }, { ignore: [404] })
      );
      if (llmProxy) {
        const proxy = llmProxy;
        await attempt(async () => {
          const unmatched = proxy.interceptedRequests.filter(
            ({ matchingInterceptorName }) => matchingInterceptorName === undefined
          );
          expect(unmatched).toHaveLength(0);
        });
        proxy.close();
      }
      if (connectorId) {
        const id = connectorId;
        await attempt(() =>
          kbnClient.request({
            method: 'DELETE',
            path: `/api/actions/connector/${encodeURIComponent(id)}`,
            headers: { 'kbn-xsrf': 'scout-context-engine-memory' },
          })
        );
      }
      if (restrictedClient) {
        const client = restrictedClient;
        await attempt(() => client.close());
      }
      await attempt(() => esClient.security.deleteUser({ username }, { ignore: [404] }));
      await attempt(() => esClient.security.deleteRole({ name: roleName }, { ignore: [404] }));
      if (initialMemorySetting) {
        const { value } = initialMemorySetting;
        await attempt(async () => {
          if (value === undefined) {
            await kbnClient.request({
              method: 'DELETE',
              path: `${GLOBAL_SETTINGS_PATH}/${CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID}`,
            });
          } else {
            await kbnClient.uiSettings.updateGlobal({
              [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: value,
            });
          }
          await kbnClient.uiSettings.waitForEventualCacheRefresh();
        });
      }

      if (cleanupErrors.length > 0) {
        throw cleanupErrors.length === 1
          ? cleanupErrors[0]
          : new AggregateError(cleanupErrors, 'Memory smoke teardown failed');
      }
    });

    apiTest(
      'remembers a fact, dreams it into the AI index and recalls it with a citation',
      async ({ esClient }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        const proxy = llmProxy as LlmProxy;
        const client = restrictedClient as Client;

        await apiTest.step('remember the fact under session S1', async () => {
          const response = await flow.remember({
            session_id: scenario.sessionId,
            content: scenario.fact,
            ai_index_ids: [scenario.aiIndexId],
            occurred_at: OCCURRED_AT,
          });

          expect(response.status).toBe(202);
          expect(Object.keys(response.body)).toStrictEqual(['id']);
          expect(response.body.id).toMatch(UUID_PATTERN);
          rememberId = response.body.id;
        });

        await apiTest.step('the stored session memory carries the owner and content', async () => {
          const deadline = Date.now() + STORED_MEMORY_TIMEOUT_MS;
          let stored: StoredSessionMemory | undefined;
          while (!stored && Date.now() < deadline) {
            try {
              const result = await client.search<StoredSessionMemory>({
                index: SESSION_MEMORY_DATA_STREAM,
                query: { term: { id: rememberId } },
                size: 1,
                ignore_unavailable: true,
              });
              stored = result.hits.hits[0]?._source;
            } catch (error) {
              // The data stream is created by the first write, and its shards may not be allocated yet.
              const { statusCode } = error as { statusCode?: number };
              if (statusCode !== 404 && statusCode !== 503) {
                throw error;
              }
            }
            if (!stored) {
              await sleep(1_000);
            }
          }

          expect(stored).toBeDefined();
          expect(stored).toMatchObject({
            id: rememberId,
            user_id: profileUid,
            session_id: scenario.sessionId,
            space: 'default',
            ai_index_id: [scenario.aiIndexId],
            content: scenario.fact,
            occurred_at: OCCURRED_AT,
          });
        });

        await apiTest.step('dream the memory once, with the model scripted', async () => {
          const dreamingWorkflowId = workflowIds.find((id) =>
            id.startsWith(`${DREAMING_WORKFLOW_ID}-`)
          );
          expect(dreamingWorkflowId).toBeDefined();

          const consolidated = proxy.interceptors.toolChoice({
            name: STRUCTURED_OUTPUT_TOOL,
            response: createToolCallMessage(STRUCTURED_OUTPUT_TOOL, {
              response: {
                entities: [],
                facts: [
                  {
                    ref: 'new:1',
                    type: 'project',
                    title: scenario.projectName,
                    content: scenario.fact,
                    source_memory_ids: [`session-memory:${rememberId}`],
                  },
                ],
              },
            }),
          });

          // Observe a rejection now: if an assertion below fails first, the interceptor's own
          // timeout must not surface later as an unhandled rejection that hides that failure.
          consolidated.catch(() => undefined);

          const run = await flow.runDreaming(scenario.aiIndexId);
          expect(run.status).toBe(200);
          expect(run.body.failed).toStrictEqual([]);
          expect(run.body.skipped).not.toContain(dreamingWorkflowId);
          expect(run.body.executions.map(({ workflow_id: id }) => id)).toContain(
            dreamingWorkflowId
          );

          await Promise.race([
            consolidated,
            sleep(DREAMING_INTERCEPTOR_TIMEOUT_MS + 5_000).then(() => {
              throw new Error('The dreaming prompt never reached the LLM proxy');
            }),
          ]);

          const prompted = proxy.interceptedRequests.filter(
            ({ matchingInterceptorName }) => matchingInterceptorName !== undefined
          );
          expect(prompted).toHaveLength(1);
          const prompt = messagesText(prompted[0].requestBody);
          expect(prompt).toContain(scenario.fact);
          expect(prompt).toContain(`session-memory:${rememberId}`);
          // The prompt is JSON-serialized, so the quotes around the key and value are escaped.
          expect(prompt).toMatch(new RegExp(`occurred_at\\W+${OCCURRED_AT}`));
          expect(proxy.interceptedRequests).toHaveLength(1);
        });

        await apiTest.step('recall without user_id returns the dreamed fact', async () => {
          // No `user_id`: an API key caller recalls for itself without looking up its profile UID.
          const { result } = await flow.pollRecall({
            query: scenario.recallQuery,
            aiIndexId: scenario.aiIndexId,
            matches: scenario.containsFact,
            timeoutMs: RECALL_TIMEOUT_MS,
            intervalMs: RECALL_INTERVAL_MS,
          });

          expect(scenario.recallQuery).not.toContain(scenario.codename);
          expect(result.source).toBe(`ai_index:${scenario.aiIndexId}`);
          expect(result.content).toContain(scenario.fact);

          const dreamed = await esClient.search({
            index: scenario.backingIndex,
            query: { term: { id: result.id } },
          });
          expect(dreamed.hits.hits).toHaveLength(1);

          const ki = await flow.getKi(scenario.aiIndexId, result.id, scenario.backingIndex);
          expect(ki.status).toBe(200);
          expect(ki.body.document.type).toBe('fact.project');
          const citations = (ki.body.document.references ?? []).map(
            ({ uri, relation }) => `${relation} ${uri}`
          );
          expect(citations).toContain(`derived_from session-memory://${rememberId}`);

          const defaultFormatRecall = await flow.recall({
            query: scenario.recallQuery,
            userId: profileUid,
            aiIndexId: scenario.aiIndexId,
          });
          expect(defaultFormatRecall.status).toBe(200);
          expect(Object.keys(defaultFormatRecall.body).sort()).toStrictEqual([
            'context',
            'took_ms',
          ]);
          expect(typeof defaultFormatRecall.body.context).toBe('string');
          expect(typeof defaultFormatRecall.body.took_ms).toBe('number');
          expect(defaultFormatRecall.body.took_ms).toBeGreaterThanOrEqual(0);

          const parsedYaml = parse(defaultFormatRecall.body.context) as {
            results: RecallResult[];
          };
          const yamlResult = parsedYaml.results.find(({ id }) => id === result.id);
          expect(yamlResult).toBeDefined();
          expect(yamlResult?.source).toBe(`ai_index:${scenario.aiIndexId}`);
          expect(yamlResult?.content).toContain(scenario.fact);
        });
      }
    );
  }
);

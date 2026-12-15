/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { errors } from '@elastic/elasticsearch';
import type { Client } from '@elastic/elasticsearch';
import type { RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import { serviceAccountUserId } from '@kbn/agent-builder-common';
import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import {
  createGenAiConnectorForProxy,
  deleteConnectorById,
} from '../../../../scout_agent_builder_shared/lib/connector_kbn';
import { setupAgentDirectAnswer } from '../../../../scout_agent_builder_shared/lib/proxy_scenario';
import { deleteConversationsByIds } from '../../../../scout_agent_builder_shared/lib/conversations_es';
import { uniqueServiceAccountName } from '../../../../scout_agent_builder_shared/lib/service_accounts_es';
import { createSystemIndicesEsClient } from '../../../../scout_agent_builder_shared/lib/system_indices_es_client';
import {
  apiTest,
  API_AGENT_BUILDER,
  COMMON_HEADERS,
  ELASTIC_API_VERSION,
  postConverse,
} from '../fixtures';

// Bindings need user-managed Elasticsearch service accounts, which serverless (UIAM) does not offer.
const STATEFUL_ONLY = tags.stateful.classic;

const AGENT_PATH = (id: string) => `${API_AGENT_BUILDER}/agents/${encodeURIComponent(id)}`;
const AI_INDEX_PATH = '/api/context_engine/ai_index';
const AI_INDEX_BY_ID_PATH = (id: string) => `${AI_INDEX_PATH}/${encodeURIComponent(id)}`;
const AI_INDEX_DREAMING_PATH = (id: string) =>
  `/internal/context_engine/ai_index/${encodeURIComponent(id)}/dreaming`;
const SERVICE_ACCOUNTS_PATH = '/internal/security/service_account';
// Binding has no public API; the Scout test plugin exposes the agent registry call on this route.
const BIND_TEST_PATH = (id: string) =>
  `/internal/agent_builder_test/agents/${encodeURIComponent(id)}/service_account`;
const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';
const SESSION_EVENTS_DATA_STREAM = '.context-engine-session-events';
// The save runs in a hook after the round has returned.
const SESSION_EVENTS_TIMEOUT = 30_000;

interface GlobalUiSettingsResponse {
  settings?: Record<string, { userValue?: boolean }>;
}

interface StoredSessionEvent {
  type: string;
  user_id: string;
  ai_index_id: string[];
}

apiTest.describe(
  'Agent Builder — session events of an agent bound to a service account',
  { tag: STATEFUL_ONLY },
  () => {
    const runId = randomUUID();
    const agentId = `bound-session-events-agent-${runId}`;
    const serviceAccountRole = `bound-session-events-role-${runId}`;
    // The account can write the first AI index and only read the second.
    const aiIndexId = `bound-session-events-ai-index-${runId}`;
    const aiIndexDest = `ai-index-idx-bound-session-events-${runId}`;
    const readOnlyAiIndexId = `bound-session-events-read-only-ai-index-${runId}`;
    const readOnlyAiIndexDest = `ai-index-idx-bound-session-events-read-only-${runId}`;
    const aiIndices = [
      { id: aiIndexId, dest: aiIndexDest },
      { id: readOnlyAiIndexId, dest: readOnlyAiIndexDest },
    ];

    let admin: RoleApiCredentials;
    let adminCookieHeader: Record<string, string>;
    let serviceAccountId: string;
    let llmProxy: LlmProxy;
    let connectorId: string;
    let sysEsClient: Client;
    let initialMemorySetting: boolean | undefined;
    const conversationIds: string[] = [];

    const adminHeaders = () => ({
      ...COMMON_HEADERS,
      ...admin.apiKeyHeader,
      'elastic-api-version': ELASTIC_API_VERSION,
    });

    // The data stream only answers requests that name the Kibana product. Its first write creates
    // it, and until its shard has started a search answers 503: that reads as no events yet.
    const findSessionEvents = async (conversationId: string): Promise<StoredSessionEvent[]> => {
      try {
        const response = await sysEsClient.search<StoredSessionEvent>(
          {
            index: SESSION_EVENTS_DATA_STREAM,
            ignore_unavailable: true,
            size: 50,
            query: { term: { session_id: conversationId } },
          },
          { headers: { 'x-elastic-product-origin': 'kibana' } }
        );
        return response.hits.hits.flatMap(({ _source }) => (_source ? [_source] : []));
      } catch (error) {
        if (error instanceof errors.ResponseError && error.statusCode === 503) {
          return [];
        }
        throw error;
      }
    };

    apiTest.beforeAll(
      async ({ apiClient, kbnClient, esClient, config, requestAuth, samlAuth, log }) => {
        admin = await requestAuth.getApiKeyForAdmin();
        ({ cookieHeader: adminCookieHeader } = await samlAuth.asInteractiveUser('admin'));
        sysEsClient = await createSystemIndicesEsClient(esClient, config);
        llmProxy = await createLlmProxy(log);
        ({ id: connectorId } = await createGenAiConnectorForProxy(kbnClient, llmProxy));

        const { data } = await kbnClient.request<GlobalUiSettingsResponse>({
          method: 'GET',
          path: GLOBAL_SETTINGS_PATH,
        });
        initialMemorySetting = data.settings?.[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]?.userValue;
        await kbnClient.uiSettings.updateGlobal({
          [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true,
        });
        await kbnClient.uiSettings.waitForEventualCacheRefresh();

        // A round is tagged only with the AI indices that take memories (dreaming on) and that the
        // account can write.
        for (const { id, dest } of aiIndices) {
          const aiIndex = await apiClient.post(AI_INDEX_PATH, {
            headers: adminHeaders(),
            body: { id, dest: { type: 'index', value: dest }, automations: [], sources: [] },
            responseType: 'json',
          });
          expect(aiIndex, JSON.stringify(aiIndex.body)).toHaveStatusCode(201);

          const dreaming = await apiClient.put(AI_INDEX_DREAMING_PATH(id), {
            headers: { ...COMMON_HEADERS, ...admin.apiKeyHeader, 'elastic-api-version': '1' },
            body: { enabled: true, facts: [{ type: 'preference' }] },
            responseType: 'json',
          });
          expect(dreaming, JSON.stringify(dreaming.body)).toHaveStatusCode(200);
        }

        // The run resolves the agent's AI indices as the account, which needs to read them, and
        // Context Engine checks its write privilege and write access to each AI index it tags.
        await kbnClient.request({
          method: 'PUT',
          path: `/api/security/role/${serviceAccountRole}`,
          headers: { 'elastic-api-version': ELASTIC_API_VERSION },
          body: {
            elasticsearch: {
              cluster: [],
              indices: [
                { names: [aiIndexDest], privileges: ['read', 'write'] },
                { names: [readOnlyAiIndexDest], privileges: ['read'] },
              ],
            },
            kibana: [
              {
                base: [],
                feature: { agentBuilder: ['all'], actions: ['read'], contextEngine: ['all'] },
                spaces: ['*'],
              },
            ],
          },
        });
        // Created through Kibana, which keeps the credential Core exchanges for a run-time token.
        const serviceAccountName = uniqueServiceAccountName('bound-session-events');
        const { data: account } = await kbnClient.request<{ id: string }>({
          method: 'POST',
          path: SERVICE_ACCOUNTS_PATH,
          headers: { ...COMMON_HEADERS, ...adminCookieHeader },
          body: {
            name: serviceAccountName,
            fullName: serviceAccountName,
            roles: [serviceAccountRole],
          },
        });
        serviceAccountId = account.id;

        const agent = await apiClient.post(`${API_AGENT_BUILDER}/agents`, {
          headers: adminHeaders(),
          body: {
            id: agentId,
            name: 'Bound agent with an AI index',
            description: 'Saves its rounds to Context Engine as its service account',
            configuration: {
              instructions: 'Answer briefly.',
              tools: [],
              ai_indices: [aiIndexId, readOnlyAiIndexId],
            },
          },
          responseType: 'json',
        });
        expect(agent, JSON.stringify(agent.body)).toHaveStatusCode(200);

        const bound = await apiClient.put(BIND_TEST_PATH(agentId), {
          headers: adminHeaders(),
          body: { service_account_id: serviceAccountId },
          responseType: 'json',
        });
        expect(bound, JSON.stringify(bound.body)).toHaveStatusCode(200);
      }
    );

    apiTest.afterAll(async ({ apiClient, kbnClient }) => {
      try {
        llmProxy.close();
        await apiClient.delete(AGENT_PATH(agentId), {
          headers: adminHeaders(),
          responseType: 'json',
        });
        for (const { id } of aiIndices) {
          await kbnClient.request({
            method: 'DELETE',
            path: AI_INDEX_BY_ID_PATH(id),
            headers: adminHeaders(),
            ignoreErrors: [404],
          });
        }
        await deleteConnectorById(kbnClient, connectorId);
        await deleteConversationsByIds(kbnClient, conversationIds);
        if (serviceAccountId) {
          await kbnClient.request({
            method: 'DELETE',
            path: `${SERVICE_ACCOUNTS_PATH}/${encodeURIComponent(serviceAccountId)}?force=true`,
            headers: { ...COMMON_HEADERS, ...adminCookieHeader },
            ignoreErrors: [404],
          });
        }
        await kbnClient.request({
          method: 'DELETE',
          path: `/api/security/role/${serviceAccountRole}`,
          headers: { 'elastic-api-version': ELASTIC_API_VERSION },
          ignoreErrors: [404],
        });
      } finally {
        // Restored even when the cleanup above fails, so later suites do not inherit memory on.
        if (initialMemorySetting === undefined) {
          await kbnClient.request({
            method: 'DELETE',
            path: `${GLOBAL_SETTINGS_PATH}/${CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID}`,
          });
        } else {
          await kbnClient.uiSettings.updateGlobal({
            [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: initialMemorySetting,
          });
        }
      }
    });

    apiTest('saves the round under the identity of the service account', async ({ apiClient }) => {
      await setupAgentDirectAnswer({ proxy: llmProxy, response: 'hello from the account' });
      const res = await postConverse(
        apiClient,
        admin.apiKeyHeader,
        { agent_id: agentId, input: 'hello', connector_id: connectorId },
        'task_manager'
      );
      expect(res, JSON.stringify(res.body)).toHaveStatusCode(200);
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
      const { conversation_id: conversationId } = res.body as { conversation_id: string };
      conversationIds.push(conversationId);

      // Waits for both events: one being searchable does not mean the other is yet.
      await expect
        .poll(
          async () => (await findSessionEvents(conversationId)).map(({ type }) => type).sort(),
          { timeout: SESSION_EVENTS_TIMEOUT }
        )
        .toStrictEqual(['assistant', 'user']);

      // Tagged with the AI index the account can write, not the one it can only read.
      const events = await findSessionEvents(conversationId);
      for (const event of events) {
        expect(event.user_id).toBe(serviceAccountUserId(serviceAccountId));
        expect(event.ai_index_id).toStrictEqual([aiIndexId]);
      }
    });
  }
);

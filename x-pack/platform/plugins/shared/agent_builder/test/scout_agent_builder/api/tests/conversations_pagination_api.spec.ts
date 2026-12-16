/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import { MAX_CONVERSATIONS_PER_PAGE } from '../../../../common/constants';
import type { ChatResponse } from '../../../../common/http_api/chat';
import type { ListConversationsResponse } from '../../../../common/http_api/conversations';
import type { AuthedApiClient } from '../../../scout_agent_builder_shared/lib/authed_api_client';
import {
  createAgentViaKbn,
  deleteAgentViaKbn,
} from '../../../scout_agent_builder_shared/lib/agents_kbn';
import {
  createGenAiConnectorForProxy,
  deleteConnectorById,
} from '../../../scout_agent_builder_shared/lib/connector_kbn';
import { setupAgentDirectAnswer } from '../../../scout_agent_builder_shared/lib/proxy_scenario';
import { apiTest } from '../fixtures';
import { API_AGENT_BUILDER, CHAT_CONVERSATIONS_INDEX } from '../fixtures/constants';

// Use a small per_page so pagination tests don't require 50+ conversations.
const PER_PAGE = 5;
const CONVERSATION_COUNT = 7;
const CONVERSATIONS_PATH = `${API_AGENT_BUILDER}/conversations`;

apiTest.describe(
  'Agent Builder — conversations list pagination API',
  { tag: [...tags.stateful.classic, ...tags.serverless.search] },
  () => {
    const agentId = 'pagination-test-agent';
    let llmProxy: LlmProxy;
    let connectorId: string;
    // IDs of the conversations created in beforeAll.
    let conversationIds: string[] = [];

    async function createConversation(
      asAdmin: AuthedApiClient,
      input: string,
      title: string
    ): Promise<string> {
      await setupAgentDirectAnswer({
        proxy: llmProxy,
        title,
        response: `Response to: ${input}`,
      });
      const res = await asAdmin.post(`${API_AGENT_BUILDER}/converse`, {
        body: {
          input,
          agent_id: agentId,
          connector_id: connectorId,
          _execution_mode: 'local',
        },
        responseType: 'json',
      });
      expect(res).toHaveStatusCode(200);
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
      return (res.body as ChatResponse).conversation_id;
    }

    apiTest.beforeAll(async ({ log, kbnClient, asAdmin }) => {
      llmProxy = await createLlmProxy(log);
      const { id } = await createGenAiConnectorForProxy(kbnClient, llmProxy);
      connectorId = id;

      // Create a dedicated agent so every list request can be filtered to only
      // the conversations created by this suite, regardless of what other tests
      // have left behind.
      await createAgentViaKbn(kbnClient, {
        id: agentId,
        name: 'Pagination Test Agent',
      });

      // With per_page=5 this gives a full page 1 (5) and a partial page 2 (2),
      // which is enough to exercise all page math.
      const ids: string[] = [];
      for (let i = 0; i < CONVERSATION_COUNT; i++) {
        ids.push(
          await createConversation(
            asAdmin,
            `Pagination test message ${i + 1}`,
            `Pagination test conversation ${i + 1}`
          )
        );
      }
      conversationIds = ids;
    });

    apiTest.afterAll(async ({ kbnClient, esClient }) => {
      llmProxy.close();
      await deleteConnectorById(kbnClient, connectorId);
      await deleteAgentViaKbn(kbnClient, agentId);
      await esClient.deleteByQuery({
        index: CHAT_CONVERSATIONS_INDEX,
        query: { match_all: {} },
        wait_for_completion: true,
        refresh: true,
        conflicts: 'proceed',
        ignore_unavailable: true,
      });
    });

    apiTest('response includes pagination with total, page, and per_page', async ({ asAdmin }) => {
      const res = await asAdmin.get(
        `${CONVERSATIONS_PATH}?${new URLSearchParams({
          agent_id: agentId,
          per_page: String(PER_PAGE),
        })}`,
        { responseType: 'json' }
      );

      expect(res).toHaveStatusCode(200);
      const body = res.body as ListConversationsResponse;
      expect(typeof body.pagination.total).toBe('number');
      expect(body.pagination.total).toBeGreaterThanOrEqual(CONVERSATION_COUNT);
      expect(body.pagination.page).toBe(1);
      expect(body.pagination.per_page).toBe(PER_PAGE);
    });

    apiTest(
      'defaults to page=1 and per_page=MAX_CONVERSATIONS_PER_PAGE when not provided',
      async ({ asAdmin }) => {
        const res = await asAdmin.get(
          `${CONVERSATIONS_PATH}?${new URLSearchParams({ agent_id: agentId })}`,
          { responseType: 'json' }
        );

        expect(res).toHaveStatusCode(200);
        const body = res.body as ListConversationsResponse;
        expect(body.pagination.page).toBe(1);
        expect(body.pagination.per_page).toBe(MAX_CONVERSATIONS_PER_PAGE);
        // All test conversations fit within the default page size.
        const ids = body.results.map((c) => c.id);
        for (const id of conversationIds) {
          expect(ids).toContain(id);
        }
      }
    );

    apiTest('per_page limits the number of results returned', async ({ asAdmin }) => {
      const res = await asAdmin.get(
        `${CONVERSATIONS_PATH}?${new URLSearchParams({
          agent_id: agentId,
          per_page: String(PER_PAGE),
        })}`,
        { responseType: 'json' }
      );

      expect(res).toHaveStatusCode(200);
      expect((res.body as ListConversationsResponse).results).toHaveLength(PER_PAGE);
    });

    apiTest('per_page exceeding the maximum returns 400', async ({ asAdmin }) => {
      const res = await asAdmin.get(
        `${CONVERSATIONS_PATH}?${new URLSearchParams({
          per_page: String(MAX_CONVERSATIONS_PER_PAGE + 1),
        })}`,
        { responseType: 'json' }
      );

      expect(res).toHaveStatusCode(400);
    });

    apiTest('page=2 returns the second page of results', async ({ asAdmin }) => {
      const res = await asAdmin.get(
        `${CONVERSATIONS_PATH}?${new URLSearchParams({
          agent_id: agentId,
          per_page: String(PER_PAGE),
          page: '2',
        })}`,
        { responseType: 'json' }
      );

      expect(res).toHaveStatusCode(200);
      const body = res.body as ListConversationsResponse;
      // 7 conversations ÷ per_page=5 → page 2 has 2 items.
      expect(body.results.length).toBeGreaterThanOrEqual(1);
      expect(body.pagination.page).toBe(2);
    });

    apiTest(
      'pages are non-overlapping and together cover all conversations',
      async ({ asAdmin }) => {
        const page1Res = await asAdmin.get(
          `${CONVERSATIONS_PATH}?${new URLSearchParams({
            agent_id: agentId,
            per_page: String(PER_PAGE),
            page: '1',
          })}`,
          { responseType: 'json' }
        );
        const page2Res = await asAdmin.get(
          `${CONVERSATIONS_PATH}?${new URLSearchParams({
            agent_id: agentId,
            per_page: String(PER_PAGE),
            page: '2',
          })}`,
          { responseType: 'json' }
        );

        expect(page1Res).toHaveStatusCode(200);
        expect(page2Res).toHaveStatusCode(200);

        const page1 = page1Res.body as ListConversationsResponse;
        const page2 = page2Res.body as ListConversationsResponse;

        const page1Ids = new Set(page1.results.map((c) => c.id));
        const page2Ids = new Set(page2.results.map((c) => c.id));

        // No ID appears on both pages.
        for (const id of page2Ids) {
          expect(page1Ids.has(id)).toBe(false);
        }

        // All created IDs are covered across the two pages.
        const allIds = new Set([...page1Ids, ...page2Ids]);
        for (const id of conversationIds) {
          expect(allIds.has(id)).toBe(true);
        }
      }
    );

    apiTest('sort_order=asc returns oldest conversations first', async ({ asAdmin }) => {
      const res = await asAdmin.get(
        `${CONVERSATIONS_PATH}?${new URLSearchParams({
          agent_id: agentId,
          sort_order: 'asc',
        })}`,
        { responseType: 'json' }
      );

      expect(res).toHaveStatusCode(200);
      const updatedAt = (res.body as ListConversationsResponse).results.map((c) =>
        new Date(c.updated_at).getTime()
      );
      for (let i = 1; i < updatedAt.length; i++) {
        expect(updatedAt[i]).toBeGreaterThanOrEqual(updatedAt[i - 1]);
      }
    });

    apiTest('page * per_page exceeding MAX_RESULT_WINDOW returns 400', async ({ asAdmin }) => {
      // MAX_RESULT_WINDOW = 10_000; page=201 * per_page=50 = 10_050 > 10_000.
      const res = await asAdmin.get(
        `${CONVERSATIONS_PATH}?${new URLSearchParams({
          per_page: '50',
          page: '201',
        })}`,
        { responseType: 'json' }
      );

      expect(res).toHaveStatusCode(400);
    });
  }
);

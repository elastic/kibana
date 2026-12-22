/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import {
  createGenAiConnectorForProxy,
  deleteConnectorById,
} from '../../../../scout_agent_builder_shared/lib/connector_kbn';
import { setupAgentDirectAnswer } from '../../../../scout_agent_builder_shared/lib/proxy_scenario';
import {
  setupAnswerAgentCallsInvalidTool,
  apiTest,
  API_AGENT_BUILDER,
  COMMON_HEADERS,
  getConversation,
  postConverse,
  type ExecutionMode,
} from '../fixtures';

const EXECUTION_MODES: ExecutionMode[] = ['local', 'task_manager'];

const toolContentToErrorMessage = (toolContent: string): string => {
  try {
    const parsed = JSON.parse(toolContent) as { response?: unknown };
    const fromParsed =
      typeof parsed === 'object' && parsed !== null && typeof parsed.response === 'string'
        ? parsed.response
        : undefined;
    return fromParsed ?? toolContent;
  } catch {
    return toolContent;
  }
};

apiTest.describe(
  'Agent Builder — converse error handling API',
  { tag: [...tags.stateful.classic, ...tags.serverless.search] },
  () => {
    let adminCredentials: RoleApiCredentials;
    let llmProxy: LlmProxy;
    let connectorId: string;
    const conversationIds: string[] = [];

    apiTest.beforeAll(async ({ requestAuth, log, kbnClient }) => {
      adminCredentials = await requestAuth.getApiKeyForAdmin();
      llmProxy = await createLlmProxy(log);
      const { id } = await createGenAiConnectorForProxy(kbnClient, llmProxy);
      connectorId = id;
    });

    apiTest.afterAll(async ({ asAdmin, kbnClient }) => {
      for (const id of conversationIds) {
        await asAdmin.delete(`${API_AGENT_BUILDER}/conversations/${encodeURIComponent(id)}`);
      }
      llmProxy.close();
      await deleteConnectorById(kbnClient, connectorId);
    });

    apiTest(
      'rejects a request without input with 400, before anything runs',
      async ({ apiClient }) => {
        const requestsBefore = llmProxy.interceptedRequests.length;

        for (const path of ['converse', 'converse/async']) {
          for (const body of [
            { input: '' },
            { input: '   ' },
            { input: '', attachments: [] },
            { prompts: {} },
            {},
          ]) {
            const res = await apiClient.post(`${API_AGENT_BUILDER}/${path}`, {
              headers: { ...COMMON_HEADERS, ...adminCredentials.apiKeyHeader },
              body: { ...body, connector_id: connectorId },
              responseType: 'json',
            });
            expect(res, `${path} ${JSON.stringify(body)}`).toHaveStatusCode(400);
            expect(String((res.body as { message?: string }).message)).toContain(
              'No input was provided'
            );
          }
        }

        expect(llmProxy.interceptedRequests).toHaveLength(requestsBefore);
      }
    );

    for (const mode of EXECUTION_MODES) {
      apiTest(
        `[${mode}] recovers when answer agent calls unavailable tool`,
        async ({ apiClient }) => {
          const USER_PROMPT = 'Please do something';
          const MOCKED_LLM_TITLE = 'Mocked conversation title';
          const MOCKED_LLM_RESPONSE = 'Mocked LLM response';

          await setupAnswerAgentCallsInvalidTool({
            proxy: llmProxy,
            title: MOCKED_LLM_TITLE,
            response: MOCKED_LLM_RESPONSE,
          });

          const res = await postConverse(
            apiClient,
            adminCredentials.apiKeyHeader,
            { input: USER_PROMPT, connector_id: connectorId },
            mode
          );
          expect(res).toHaveStatusCode(200);
          const body = res.body as { conversation_id: string; response: { message: string } };
          conversationIds.push(body.conversation_id);
          await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

          expect(body.response.message).toBe(MOCKED_LLM_RESPONSE);
          const retryRequest = llmProxy.interceptedRequests.find(
            (request) => request.matchingInterceptorName === 'final-assistant-response'
          )?.requestBody;
          expect(retryRequest).toBeDefined();
          const messages = (
            retryRequest as { messages: Array<{ role?: string; content?: unknown }> }
          ).messages;
          const lastToolMessage = [...messages]
            .reverse()
            .find((m) => m?.role === 'tool' && typeof m?.content === 'string');
          expect(lastToolMessage).toBeDefined();
          const toolContent = lastToolMessage!.content as string;
          const errorMessage = toolContentToErrorMessage(toolContent);
          expect(String(errorMessage)).toContain(
            'ERROR: tool_not_found - called a tool which was not available'
          );
        }
      );

      // `action: 'regenerate'` was removed server-side; the field is still accepted for
      // backward compatibility and ignored, so the request behaves like a normal converse call.
      apiTest(
        `[${mode}] ignores the deprecated regenerate action and appends a new round`,
        async ({ apiClient }) => {
          const RESPONSE_1 = 'First response';
          const RESPONSE_2 = 'Second response';
          const MOCKED_LLM_TITLE = 'Test Conversation';

          await setupAgentDirectAnswer({
            proxy: llmProxy,
            title: MOCKED_LLM_TITLE,
            response: RESPONSE_1,
          });
          const first = await postConverse(
            apiClient,
            adminCredentials.apiKeyHeader,
            { input: 'First message', connector_id: connectorId },
            mode
          );
          expect(first).toHaveStatusCode(200);
          const conversationId = (first.body as { conversation_id: string }).conversation_id;
          conversationIds.push(conversationId);
          await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

          await setupAgentDirectAnswer({
            proxy: llmProxy,
            continueConversation: true,
            response: RESPONSE_2,
          });
          const second = await postConverse(
            apiClient,
            adminCredentials.apiKeyHeader,
            {
              conversation_id: conversationId,
              connector_id: connectorId,
              action: 'regenerate',
              input: 'Second message',
            },
            mode
          );
          expect(second).toHaveStatusCode(200);
          await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
          expect((second.body as { response: { message: string } }).response.message).toBe(
            RESPONSE_2
          );

          const conversation = await getConversation(
            apiClient,
            adminCredentials.apiKeyHeader,
            conversationId
          );
          expect(conversation.rounds).toHaveLength(2);
          expect(conversation.rounds[0].input.message).toBe('First message');
          expect(conversation.rounds[0].response.message).toBe(RESPONSE_1);
          expect(conversation.rounds[1].input.message).toBe('Second message');
          expect(conversation.rounds[1].response.message).toBe(RESPONSE_2);
        }
      );
    }
  }
);

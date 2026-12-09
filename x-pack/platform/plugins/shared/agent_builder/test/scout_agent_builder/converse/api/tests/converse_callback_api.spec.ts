/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  AgentBuilderErrorCode,
  ConversationAccessControlMode,
  ConversationOriginType,
  isConversationCreatedEvent,
  isConversationUpdatedEvent,
  isExecutionTerminatedEvent,
  isRoundCompleteEvent,
} from '@kbn/agent-builder-common';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import type {
  ChatCallbackAcceptedResponse,
  ChatCallbackEventResponse,
  ChatCallbackFailureResponse,
  ChatCallbackResponse,
} from '../../../../../common/http_api/chat_callback';
import type { ListConversationsResponse } from '../../../../../common/http_api/conversations';
import {
  CallbackTestServer,
  type CallbackTestServerRequest,
} from '../../../../scout_agent_builder_shared/lib/callback_test_server';
import {
  createGenAiConnectorForProxy,
  deleteConnectorById,
} from '../../../../scout_agent_builder_shared/lib/connector_kbn';
import {
  setupAgentDirectAnswer,
  setupAgentDirectError,
  setupAgentHangingAnswer,
} from '../../../../scout_agent_builder_shared/lib/proxy_scenario';
import {
  apiTest,
  COMMON_HEADERS,
  INTERNAL_AGENT_BUILDER,
  API_AGENT_BUILDER,
  ELASTIC_API_VERSION,
  getConversation,
} from '../fixtures';

const INTERNAL_API_VERSION = '1';

apiTest.describe(
  'Agent Builder - converse callback API',
  { tag: [...tags.stateful.classic, ...tags.serverless.search] },
  () => {
    // Executions outlive the suite, so fixed keys would replay a previous run's executions.
    const testRunId = randomUUID();

    let adminCredentials: RoleApiCredentials;
    let adminInteractiveCookieHeader: Record<string, string>;
    let llmProxy: LlmProxy;
    let connectorId: string;
    let callbackServer: CallbackTestServer;
    let callbackServerUrl: string;
    const conversationIds = new Set<string>();

    apiTest.beforeAll(async ({ requestAuth, samlAuth, log, kbnClient }) => {
      adminCredentials = await requestAuth.getApiKeyForAdmin();
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      adminInteractiveCookieHeader = cookieHeader;

      llmProxy = await createLlmProxy(log);
      const { id } = await createGenAiConnectorForProxy(kbnClient, llmProxy);
      connectorId = id;

      callbackServer = new CallbackTestServer();
      callbackServerUrl = await callbackServer.start();
    });

    apiTest.afterAll(async ({ asAdmin, kbnClient }) => {
      // Concurrent deletes share a single index refresh cycle; serially they add up to ~5s each.
      await Promise.all(
        [...conversationIds].map((conversationId) =>
          asAdmin.delete(`${API_AGENT_BUILDER}/conversations/${encodeURIComponent(conversationId)}`)
        )
      );

      await callbackServer.stop();
      llmProxy.close();
      await deleteConnectorById(kbnClient, connectorId);
    });

    const internalHeaders = () => ({
      ...COMMON_HEADERS,
      ...adminInteractiveCookieHeader,
      'elastic-api-version': INTERNAL_API_VERSION,
    });

    const publicHeaders = () => ({
      ...COMMON_HEADERS,
      ...adminCredentials.apiKeyHeader,
      'elastic-api-version': ELASTIC_API_VERSION,
    });

    const isEventPayload = (payload: ChatCallbackResponse): payload is ChatCallbackEventResponse =>
      'event' in payload;

    /**
     * Consumes streamed callback requests until one matches the predicate,
     * returning every request received along the way (match included).
     */
    const collectCallbackRequestsUntil = async (
      predicate: (payload: ChatCallbackResponse) => boolean
    ): Promise<CallbackTestServerRequest[]> => {
      const requests: CallbackTestServerRequest[] = [];
      let matched = false;
      while (!matched) {
        const request = await callbackServer.waitForRequest();
        requests.push(request);
        matched = predicate(request.body as ChatCallbackResponse);
      }
      return requests;
    };

    const isExecutionTerminatedEventPayload = (payload: ChatCallbackResponse): boolean =>
      isEventPayload(payload) && isExecutionTerminatedEvent(payload.event);

    const isConversationEventPayload = (payload: ChatCallbackResponse): boolean =>
      isEventPayload(payload) &&
      (isConversationCreatedEvent(payload.event) || isConversationUpdatedEvent(payload.event));

    /** Consumes streamed callback requests through the terminal execution_terminated event. */
    const collectRequestsUntilTerminated = () =>
      collectCallbackRequestsUntil(isExecutionTerminatedEventPayload);

    /**
     * Consumes the streamed callback requests of a whole execution. execution_terminated is
     * delivered as it arrives, right after the conversation write, and the conversation_created or
     * conversation_updated event follows it, so this reads through both.
     */
    const collectCompletedExecutionRequests = async () => {
      const requests = await collectRequestsUntilTerminated();
      return [...requests, ...(await collectCallbackRequestsUntil(isConversationEventPayload))];
    };

    /** Waits for the terminal failure payload, skipping streamed event payloads. */
    const waitForFailurePayload = async (): Promise<ChatCallbackFailureResponse> => {
      const requests = await collectCallbackRequestsUntil((payload) => !isEventPayload(payload));
      return requests[requests.length - 1].body as ChatCallbackFailureResponse;
    };

    const getEvents = (requests: CallbackTestServerRequest[]) =>
      requests
        .map((request) => request.body as ChatCallbackResponse)
        .filter(isEventPayload)
        .map(({ event }) => event);

    const getConversationId = (requests: CallbackTestServerRequest[]): string => {
      const conversationEvent = getEvents(requests).find(
        (event) => isConversationCreatedEvent(event) || isConversationUpdatedEvent(event)
      );
      if (!conversationEvent) {
        throw new Error('No conversation event was delivered to the callback');
      }
      return (conversationEvent.data as { conversation_id: string }).conversation_id;
    };

    const getExecutionTerminatedEvent = (requests: CallbackTestServerRequest[]) => {
      for (const event of getEvents(requests)) {
        if (isExecutionTerminatedEvent(event)) {
          return event;
        }
      }
      throw new Error('No execution_terminated event was delivered to the callback');
    };

    const getResponseMessage = (requests: CallbackTestServerRequest[]): string => {
      const { outcome } = getExecutionTerminatedEvent(requests).data;
      if (outcome.type !== 'responded') {
        throw new Error(`The execution ended with a ${outcome.type} outcome, not a response`);
      }
      return outcome.response.message;
    };

    const getExecutionId = (requests: CallbackTestServerRequest[]): string =>
      (requests[0].body as ChatCallbackEventResponse).execution_id;

    apiTest('delivers completed response to callback URL', async ({ apiClient }) => {
      const mockedLlmResponse = 'Callback LLM response';
      const mockedLlmTitle = 'Callback Conversation Title';
      await setupAgentDirectAnswer({
        proxy: llmProxy,
        title: mockedLlmTitle,
        response: mockedLlmResponse,
      });

      const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
        headers: internalHeaders(),
        body: {
          input: 'Hello callback Agent Builder',
          connector_id: connectorId,
          execution_idempotency_key: `Ev-callback-success-${testRunId}`,
          origin: {
            type: ConversationOriginType.Slack,
            external_conversation_id: 'team:T123/channel:C123/thread:callback-success',
          },
          callback: {
            url: `${callbackServerUrl}/callback?token=success`,
          },
        },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(202);

      const accepted = response.body as ChatCallbackAcceptedResponse;
      conversationIds.add(accepted.conversation_id);
      expect(typeof accepted.execution_id).toBe('string');
      expect(accepted.execution_id.length).toBeGreaterThan(0);

      const callbackRequests = await collectCompletedExecutionRequests();
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

      // Events stream incrementally: progress events come before the terminal execution_terminated,
      // and the conversation event right after it.
      expect(callbackRequests.length).toBeGreaterThan(1);

      for (const callbackRequest of callbackRequests) {
        expect(callbackRequest.method).toBe('POST');
        expect(callbackRequest.url).toBe('/callback?token=success');
        expect(callbackRequest.headers['content-type']).toBe('application/json');

        const payload = callbackRequest.body as ChatCallbackEventResponse;
        expect(payload.execution_id).toBe(accepted.execution_id);
        expect(payload.event).toBeDefined();

        // Only the retried terminal event carries an idempotency key.
        const expectedIdempotencyKey = isExecutionTerminatedEvent(payload.event)
          ? accepted.execution_id
          : undefined;
        expect(payload.idempotency_key).toBe(expectedIdempotencyKey);
      }

      // round_complete is not delivered: execution_terminated is the only terminal event.
      expect(getEvents(callbackRequests).some(isRoundCompleteEvent)).toBe(false);

      // execution_terminated is delivered as it arrives, right before the conversation event.
      const [terminatedEvent, lastEvent] = getEvents(callbackRequests).slice(-2);
      expect(isExecutionTerminatedEvent(terminatedEvent)).toBe(true);
      expect(isConversationCreatedEvent(lastEvent)).toBe(true);

      const terminated = getExecutionTerminatedEvent(callbackRequests);
      expect(getResponseMessage(callbackRequests)).toBe(mockedLlmResponse);

      // Slack executions carry the response message rendered as Block Kit.
      const surfacePayload = terminated.surface_payload;
      expect(surfacePayload?.text).toBe(mockedLlmResponse);
      expect(surfacePayload?.blocks).toStrictEqual([
        {
          type: 'rich_text',
          elements: [
            { type: 'rich_text_section', elements: [{ type: 'text', text: mockedLlmResponse }] },
          ],
        },
      ]);

      // A direct answer makes no tool calls.
      expect(terminated.tool_calls).toStrictEqual([]);

      const conversationId = getConversationId(callbackRequests);
      expect(conversationId.length).toBeGreaterThan(0);
      expect(accepted.conversation_id).toBe(conversationId);
    });

    apiTest(
      'retries execution_terminated after the Retry-After delay when the receiver answers 429',
      async ({ apiClient }) => {
        await setupAgentDirectAnswer({
          proxy: llmProxy,
          title: 'Retry-After Conversation Title',
          response: 'Retry-After LLM response',
        });

        callbackServer.respondOnceWith(
          ({ url, body }) =>
            url === '/callback?token=retry-after' &&
            isExecutionTerminatedEventPayload(body as ChatCallbackResponse),
          { status: 429, headers: { 'Retry-After': '1' } }
        );

        const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
          headers: internalHeaders(),
          body: {
            input: 'Hello Retry-After',
            connector_id: connectorId,
            execution_idempotency_key: `Ev-callback-retry-after-${testRunId}`,
            origin: {
              type: ConversationOriginType.Slack,
              external_conversation_id: 'team:T123/channel:C123/thread:callback-retry-after',
            },
            callback: {
              url: `${callbackServerUrl}/callback?token=retry-after`,
            },
          },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(202);

        const accepted = response.body as ChatCallbackAcceptedResponse;
        conversationIds.add(accepted.conversation_id);

        const throttledRequests = await collectRequestsUntilTerminated();
        const retriedRequests = await collectRequestsUntilTerminated();
        // The conversation event waits for the terminal delivery, retry included.
        const [conversationRequest] = await collectCallbackRequestsUntil(
          isConversationEventPayload
        );
        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        // The retried execution_terminated is the only request after the throttled one.
        expect(retriedRequests).toHaveLength(1);
        expect(conversationRequest.receivedAtMs).toBeGreaterThanOrEqual(
          retriedRequests[0].receivedAtMs
        );

        const throttled = throttledRequests[throttledRequests.length - 1];
        const [retried] = retriedRequests;
        const throttledPayload = throttled.body as ChatCallbackEventResponse;
        const retriedPayload = retried.body as ChatCallbackEventResponse;

        expect(retriedPayload.idempotency_key).toBe(accepted.execution_id);
        expect(throttledPayload.idempotency_key).toBe(accepted.execution_id);
        expect(retried.receivedAtMs - throttled.receivedAtMs).toBeGreaterThanOrEqual(1000);
      }
    );

    apiTest(
      'renders the Slack surface payload with attachments in place',
      async ({ apiClient }) => {
        const attachmentContent = 'Attached callback note';
        const mockedLlmResponse =
          'Here is the note:\n\n<render_attachment id="callback-note" />\n\nAnything else?';
        await setupAgentDirectAnswer({
          proxy: llmProxy,
          title: 'Callback Attachment Title',
          response: mockedLlmResponse,
        });

        const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
          headers: internalHeaders(),
          body: {
            input: 'Hello callback attachments',
            connector_id: connectorId,
            execution_idempotency_key: `Ev-callback-attachments-${testRunId}`,
            attachments: [
              { id: 'callback-note', type: 'text', data: { content: attachmentContent } },
            ],
            origin: {
              type: ConversationOriginType.Slack,
              external_conversation_id: 'team:T123/channel:C123/thread:callback-attachments',
            },
            callback: {
              url: `${callbackServerUrl}/callback?token=attachments`,
            },
          },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(202);
        conversationIds.add((response.body as ChatCallbackAcceptedResponse).conversation_id);

        const callbackRequests = await collectCompletedExecutionRequests();
        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        expect(getResponseMessage(callbackRequests)).toBe(mockedLlmResponse);

        // The payload is rendered from the stored conversation.
        const blocks = JSON.stringify(
          getExecutionTerminatedEvent(callbackRequests).surface_payload?.blocks
        );
        expect(blocks).toContain('Here is the note:');
        expect(blocks).toContain(attachmentContent);
        expect(blocks).toContain('Anything else?');
        expect(blocks).not.toContain('render_attachment');
      }
    );

    apiTest(
      'stores callback origin authorship on list and get conversation responses',
      async ({ apiClient }) => {
        const externalConversationId = 'team:T123/channel:C123/thread:callback-authorship';
        const originAuthor = {
          id: 'U123',
          full_name: 'Jane Doe',
          username: 'jane',
        };

        await setupAgentDirectAnswer({
          proxy: llmProxy,
          title: 'Callback Authorship Conversation Title',
          response: 'Callback authorship response',
        });

        const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
          headers: internalHeaders(),
          body: {
            input: 'Hello from Slack',
            connector_id: connectorId,
            execution_idempotency_key: `Ev-callback-authorship-${testRunId}`,
            access_control: {
              access_mode: ConversationAccessControlMode.Public,
            },
            origin: {
              type: ConversationOriginType.Slack,
              external_conversation_id: externalConversationId,
              author: originAuthor,
            },
            callback: {
              url: `${callbackServerUrl}/callback?token=authorship`,
            },
          },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(202);

        const accepted = response.body as ChatCallbackAcceptedResponse;
        conversationIds.add(accepted.conversation_id);

        const callbackRequests = await collectCompletedExecutionRequests();

        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        expect(getExecutionId(callbackRequests)).toBe(accepted.execution_id);
        expect(getResponseMessage(callbackRequests)).toBe('Callback authorship response');

        const conversationId = getConversationId(callbackRequests);
        expect(conversationId).toBe(accepted.conversation_id);

        const conversation = await getConversation(
          apiClient,
          adminCredentials.apiKeyHeader,
          conversationId
        );

        const listResponse = await apiClient.get(
          `${API_AGENT_BUILDER}/conversations?${new URLSearchParams({
            agent_id: conversation.agent_id,
          })}`,
          {
            headers: publicHeaders(),
            responseType: 'json',
          }
        );

        expect(listResponse).toHaveStatusCode(200);

        const listBody = listResponse.body as ListConversationsResponse;
        const listedConversation = listBody.results.find(({ id }) => id === conversationId);
        expect(listedConversation?.origin).toStrictEqual({
          external_conversation_id: externalConversationId,
        });

        expect(conversation.origin).toStrictEqual({
          external_conversation_id: externalConversationId,
        });
        expect(conversation.access_control).toStrictEqual({
          access_mode: ConversationAccessControlMode.Public,
          entries: [],
        });
        expect(conversation.rounds).toHaveLength(1);

        const firstRound = conversation.rounds[0];
        expect(firstRound.origin).toStrictEqual({
          type: ConversationOriginType.Slack,
        });
        expect(firstRound.author).toStrictEqual(originAuthor);
        expect(firstRound.input).toMatchObject({
          message: 'Hello from Slack',
        });
      }
    );

    apiTest('delivers failed response to callback URL', async ({ apiClient }) => {
      await setupAgentDirectError({
        proxy: llmProxy,
        error: { type: 'error', statusCode: 400, errorMsg: 'Callback failure error' },
      });

      const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
        headers: internalHeaders(),
        body: {
          input: 'Hello callback failure',
          connector_id: connectorId,
          execution_idempotency_key: `Ev-callback-failure-${testRunId}`,
          origin: {
            type: ConversationOriginType.Slack,
            external_conversation_id: 'team:T123/channel:C123/thread:callback-failure',
          },
          callback: {
            url: `${callbackServerUrl}/callback?token=failure`,
          },
        },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(202);

      const accepted = response.body as ChatCallbackAcceptedResponse;
      conversationIds.add(accepted.conversation_id);

      const callbackPayload = await waitForFailurePayload();
      expect(callbackPayload.execution_id).toBe(accepted.execution_id);
      expect(callbackPayload.idempotency_key).toBe(accepted.execution_id);
      expect(callbackPayload.error.code).toBe(AgentBuilderErrorCode.agentExecutionError);
      expect(typeof callbackPayload.error.message).toBe('string');
      expect(callbackPayload.error.message.length).toBeGreaterThan(0);
    });

    apiTest('delivers aborted response to callback URL', async ({ apiClient }) => {
      const finalAnswerIntercepted = setupAgentHangingAnswer({
        proxy: llmProxy,
        title: 'Callback Aborted Title',
      });

      const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
        headers: internalHeaders(),
        body: {
          input: 'Hello callback abort',
          connector_id: connectorId,
          execution_idempotency_key: `Ev-callback-abort-${testRunId}`,
          origin: {
            type: ConversationOriginType.Slack,
            external_conversation_id: 'team:T123/channel:C123/thread:callback-abort',
          },
          callback: {
            url: `${callbackServerUrl}/callback?token=abort`,
          },
        },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(202);

      const accepted = response.body as ChatCallbackAcceptedResponse;
      conversationIds.add(accepted.conversation_id);

      // Wait until the agent has issued the (hanging) final answer request so the execution is
      // running and can be aborted while in flight.
      await finalAnswerIntercepted;

      const abortResponse = await apiClient.post(
        `${INTERNAL_AGENT_BUILDER}/executions/${encodeURIComponent(accepted.execution_id)}/abort`,
        {
          headers: internalHeaders(),
          responseType: 'json',
        }
      );

      expect(abortResponse).toHaveStatusCode(200);

      const callbackPayload = await waitForFailurePayload();
      expect(callbackPayload.execution_id).toBe(accepted.execution_id);
      expect(callbackPayload.idempotency_key).toBe(accepted.execution_id);
      expect(callbackPayload.error.code).toBe(AgentBuilderErrorCode.requestAborted);
      expect(typeof callbackPayload.error.message).toBe('string');
      expect(callbackPayload.error.message.length).toBeGreaterThan(0);
    });

    apiTest(
      'returns the existing execution for a replayed idempotency key',
      async ({ apiClient }) => {
        const executionIdempotencyKey = `Ev-callback-replay-${testRunId}`;
        // Without conversation_id or origin, only the stored execution knows the conversation.
        const requestBody = {
          input: 'Hello idempotent callback',
          connector_id: connectorId,
          execution_idempotency_key: executionIdempotencyKey,
          callback: {
            url: `${callbackServerUrl}/callback?token=idempotency`,
          },
        };
        let conversationId: string;
        let executionId: string;

        await apiTest.step('first delivery schedules an execution', async () => {
          await setupAgentDirectAnswer({
            proxy: llmProxy,
            title: 'Callback Idempotency Title',
            response: 'Idempotent callback response',
          });

          const first = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
            headers: internalHeaders(),
            body: requestBody,
            responseType: 'json',
          });

          expect(first).toHaveStatusCode(202);

          const firstAccepted = first.body as ChatCallbackAcceptedResponse;
          executionId = firstAccepted.execution_id;
          conversationId = firstAccepted.conversation_id;
          conversationIds.add(conversationId);
          expect(executionId).toMatch(/^[a-f0-9]{64}$/);

          const firstRequests = await collectCompletedExecutionRequests();

          await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

          expect(getExecutionId(firstRequests)).toBe(executionId);
          // Executions without an origin get no surface payload.
          expect(getExecutionTerminatedEvent(firstRequests).surface_payload).toBeUndefined();
          expect(getConversationId(firstRequests)).toBe(conversationId);
        });

        await apiTest.step(
          'replayed delivery is a no-op returning the existing execution',
          async () => {
            const replay = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
              headers: internalHeaders(),
              body: requestBody,
              responseType: 'json',
            });

            expect(replay).toHaveStatusCode(202);

            const replayAccepted = replay.body as ChatCallbackAcceptedResponse;
            expect(replayAccepted.execution_id).toBe(executionId);
            expect(replayAccepted.conversation_id).toBe(conversationId);

            // No new execution ran: no LLM call was made (no interceptor was re-armed and the
            // proxy would reject an unexpected request) and the conversation kept a single round.
            const conversation = await getConversation(
              apiClient,
              adminCredentials.apiKeyHeader,
              conversationId
            );
            expect(conversation.rounds).toHaveLength(1);
            expect(conversation.rounds[0].response.message).toBe('Idempotent callback response');
          }
        );
      }
    );

    apiTest(
      'schedules a single execution for concurrent duplicate deliveries',
      async ({ apiClient }) => {
        await setupAgentDirectAnswer({
          proxy: llmProxy,
          title: 'Callback Concurrent Idempotency Title',
          response: 'Concurrent idempotent callback response',
        });

        const requestBody = {
          input: 'Hello concurrent idempotent callback',
          connector_id: connectorId,
          execution_idempotency_key: `Ev-callback-concurrent-${testRunId}`,
          origin: {
            type: ConversationOriginType.Slack,
            external_conversation_id: 'team:T123/channel:C123/thread:callback-concurrency',
          },
          callback: {
            url: `${callbackServerUrl}/callback?token=concurrency`,
          },
        };

        const [first, second] = await Promise.all([
          apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
            headers: internalHeaders(),
            body: requestBody,
            responseType: 'json',
          }),
          apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
            headers: internalHeaders(),
            body: requestBody,
            responseType: 'json',
          }),
        ]);

        expect(first).toHaveStatusCode(202);
        expect(second).toHaveStatusCode(202);

        const firstAccepted = first.body as ChatCallbackAcceptedResponse;
        const secondAccepted = second.body as ChatCallbackAcceptedResponse;
        conversationIds.add(firstAccepted.conversation_id);
        expect(firstAccepted.execution_id).toBe(secondAccepted.execution_id);
        expect(secondAccepted.conversation_id).toBe(firstAccepted.conversation_id);

        const callbackRequests = await collectCompletedExecutionRequests();

        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        expect(getExecutionId(callbackRequests)).toBe(firstAccepted.execution_id);
        expect(getExecutionTerminatedEvent(callbackRequests)).toBeDefined();

        const conversationId = getConversationId(callbackRequests);
        expect(conversationId).toBe(firstAccepted.conversation_id);

        const conversation = await getConversation(
          apiClient,
          adminCredentials.apiKeyHeader,
          conversationId
        );
        expect(conversation.rounds).toHaveLength(1);
      }
    );

    apiTest(
      'schedules separate executions for the same key on different origins',
      async ({ apiClient }) => {
        const executionIdempotencyKey = `Ev-callback-cross-origin-${testRunId}`;
        const executionIds: string[] = [];

        for (const thread of ['cross-origin-a', 'cross-origin-b']) {
          await setupAgentDirectAnswer({
            proxy: llmProxy,
            title: `Callback Cross Origin Title ${thread}`,
            response: `Cross origin response ${thread}`,
          });

          const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
            headers: internalHeaders(),
            body: {
              input: 'Hello cross origin idempotent callback',
              connector_id: connectorId,
              execution_idempotency_key: executionIdempotencyKey,
              origin: {
                type: ConversationOriginType.Slack,
                external_conversation_id: `team:T123/channel:C123/thread:${thread}`,
              },
              callback: {
                url: `${callbackServerUrl}/callback?token=cross-origin`,
              },
            },
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(202);

          const accepted = response.body as ChatCallbackAcceptedResponse;
          conversationIds.add(accepted.conversation_id);
          executionIds.push(accepted.execution_id);

          const callbackRequests = await collectCompletedExecutionRequests();

          await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

          expect(getExecutionId(callbackRequests)).toBe(accepted.execution_id);
          expect(getExecutionTerminatedEvent(callbackRequests)).toBeDefined();
          expect(getConversationId(callbackRequests)).toBe(accepted.conversation_id);
        }

        // The same key on a different origin thread is a different event: both ran.
        expect(executionIds[0]).not.toBe(executionIds[1]);
      }
    );

    apiTest(
      'prefers a caller-provided execution id over the idempotency key',
      async ({ apiClient }) => {
        await setupAgentDirectAnswer({
          proxy: llmProxy,
          title: 'Callback Execution Id Precedence Title',
          response: 'Execution id precedence response',
        });

        const executionId = randomUUID();

        const response = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
          headers: internalHeaders(),
          body: {
            input: 'Hello execution id precedence callback',
            connector_id: connectorId,
            execution_id: executionId,
            execution_idempotency_key: `Ev-callback-precedence-${testRunId}`,
            origin: {
              type: ConversationOriginType.Slack,
              external_conversation_id: 'team:T123/channel:C123/thread:callback-precedence',
            },
            callback: {
              url: `${callbackServerUrl}/callback?token=precedence`,
            },
          },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(202);

        const accepted = response.body as ChatCallbackAcceptedResponse;
        conversationIds.add(accepted.conversation_id);
        expect(accepted.execution_id).toBe(executionId);

        const callbackRequests = await collectCompletedExecutionRequests();

        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        expect(getExecutionId(callbackRequests)).toBe(executionId);
        expect(getConversationId(callbackRequests)).toBe(accepted.conversation_id);
      }
    );

    apiTest('continues conversation for repeated Slack origin', async ({ apiClient }) => {
      const origin = {
        type: ConversationOriginType.Slack,
        external_conversation_id: 'team:T123/channel:C123/thread:callback-continuation',
      };
      let conversationId: string;

      await apiTest.step('first round starts a new conversation', async () => {
        await setupAgentDirectAnswer({
          proxy: llmProxy,
          title: 'Callback Continuation Title',
          response: 'First callback response',
        });

        const first = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
          headers: internalHeaders(),
          body: {
            input: 'Start callback thread',
            connector_id: connectorId,
            execution_idempotency_key: `Ev-callback-continuation-first-${testRunId}`,
            origin,
            callback: {
              url: `${callbackServerUrl}/callback?token=continuation-first`,
            },
          },
          responseType: 'json',
        });

        expect(first).toHaveStatusCode(202);

        const firstAccepted = first.body as ChatCallbackAcceptedResponse;
        conversationId = firstAccepted.conversation_id;
        conversationIds.add(conversationId);
        const firstRequests = await collectCompletedExecutionRequests();

        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        expect(getExecutionId(firstRequests)).toBe(firstAccepted.execution_id);
        expect(getExecutionTerminatedEvent(firstRequests)).toBeDefined();
        expect(getConversationId(firstRequests)).toBe(conversationId);
      });

      await apiTest.step('second round continues the same conversation', async () => {
        await setupAgentDirectAnswer({
          proxy: llmProxy,
          continueConversation: true,
          response: 'Second callback response',
        });

        const second = await apiClient.post(`${INTERNAL_AGENT_BUILDER}/converse/callback`, {
          headers: internalHeaders(),
          body: {
            input: 'Continue callback thread',
            connector_id: connectorId,
            execution_idempotency_key: `Ev-callback-continuation-second-${testRunId}`,
            origin,
            callback: {
              url: `${callbackServerUrl}/callback?token=continuation-second`,
            },
          },
          responseType: 'json',
        });

        expect(second).toHaveStatusCode(202);

        const secondAccepted = second.body as ChatCallbackAcceptedResponse;
        expect(secondAccepted.conversation_id).toBe(conversationId);
        const secondRequests = await collectCompletedExecutionRequests();

        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        expect(getExecutionId(secondRequests)).toBe(secondAccepted.execution_id);
        expect(getConversationId(secondRequests)).toBe(conversationId);
        expect(getResponseMessage(secondRequests)).toBe('Second callback response');

        const conversation = await getConversation(
          apiClient,
          adminCredentials.apiKeyHeader,
          conversationId
        );

        expect(conversation.rounds).toHaveLength(2);
        expect(conversation.rounds[0].response.message).toBe('First callback response');
        expect(conversation.rounds[1].response.message).toBe('Second callback response');
      });
    });
  }
);
